// Agenda proactiva de eventos futuros por contacto (compartida por WhatsApp, Instagram y futuras redes).
// Si el contacto dice "mañana a las 4 de la tarde voy al supermercado", agenda un disparo un rato antes (~50 min)
// para preguntarle con naturalidad si está yendo, respetando horas de silencio, pausas y ventanas de cada red.
import { isQuietHour, msUntilQuietEnd } from "./followup.js";
import { DEFAULT_TIMEZONE, localDateTime, parseLocalDateTime } from "./time-context.js";

const MIN = 60_000;
const HOUR = 60 * MIN;
const MAX_TIMEOUT_MS = 2_000_000_000; // < 2^31-1 ms para que setTimeout nunca desborde
export const MAX_CONTACT_EVENTS = 10;
export const DEFAULT_LEAD_MINUTES = 55;
const JITTER_MINUTES = 6;             // ±6 min de variación natural para no escribir a :00 clavado
const CONVERSING_GRACE_MS = 5 * MIN;  // si están charlando justo ahora, pospone unos minutos
const RETRY_DISCONNECTED_MS = 5 * MIN;
const EXPIRE_AFTER_EVENT_MS = 2 * HOUR;
const RETAIN_HISTORY_MS = 36 * HOUR;

function normalizeTopicKey(topic) {
  return String(topic ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function sameEvent(a, b) {
  const keyA = normalizeTopicKey(a.topic);
  const keyB = normalizeTopicKey(b.topic);
  if (!keyA || !keyB) return false;
  const wordsOverlap = keyA === keyB || keyA.includes(keyB) || keyB.includes(keyA);
  const closeInTime = Number.isFinite(a.eventAtMs) && Number.isFinite(b.eventAtMs)
    ? Math.abs(a.eventAtMs - b.eventAtMs) <= 4 * HOUR
    : true;
  return wordsOverlap && closeInTime;
}

/**
 * Combina la lista persistida de eventos de un contacto con los `upcomingEvents` recién extraídos por el modelo.
 * Función pura (sin I/O ni timers) para poder testearla determinísticamente.
 */
export function reconcileExtractedEvents({
  current = [],
  extracted = [],
  nowMs = Date.now(),
  timezone = DEFAULT_TIMEZONE,
  random = Math.random,
}) {
  // Limpiamos eventos muy viejos ya cerrados
  const list = (Array.isArray(current) ? current : [])
    .filter((ev) => ev && typeof ev === "object" && ev.topic && Number.isFinite(ev.eventAtMs))
    .filter((ev) => ev.eventAtMs + RETAIN_HISTORY_MS > nowMs)
    .map((ev) => ({ ...ev }));

  for (const raw of Array.isArray(extracted) ? extracted : []) {
    if (!raw || typeof raw !== "object") continue;
    const topic = String(raw.topic ?? raw.summary ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
    if (!topic || topic.length < 3) continue;
    const eventAtMs = Number.isFinite(raw.eventAtMs)
      ? raw.eventAtMs
      : parseLocalDateTime(raw.eventAt, timezone);

    if (raw.cancelled) {
      for (const existing of list) {
        if (existing.status === "pending" && sameEvent(existing, { topic, eventAtMs: eventAtMs ?? existing.eventAtMs })) {
          existing.status = "cancelled";
        }
      }
      continue;
    }

    if (!Number.isFinite(eventAtMs) || eventAtMs <= nowMs + 5 * MIN) continue;

    const leadMin = Math.min(180, Math.max(10, Number(raw.leadMinutes) || DEFAULT_LEAD_MINUTES));
    const jitterMs = Math.round(((random() * 2) - 1) * JITTER_MINUTES * MIN);
    const idealTrigger = eventAtMs - leadMin * MIN + jitterMs;
    const triggerAtMs = Math.max(nowMs + MIN, Math.min(idealTrigger, eventAtMs - 5 * MIN));
    const dt = localDateTime(eventAtMs, timezone);
    const eventAt = `${dt.dateKey} ${dt.timeLabel}`;

    const match = list.find((ev) => (ev.status === "pending" || ev.status === "sent") && sameEvent(ev, { topic, eventAtMs }));
    if (match) {
      // Si ya se envió un recordatorio para este mismo plan, no creamos otro duplicado; si seguía pendiente y cambió la hora, la actualizamos.
      if (match.status === "pending" && Math.abs(match.eventAtMs - eventAtMs) >= 10 * MIN) {
        match.eventAtMs = eventAtMs;
        match.eventAt = eventAt;
        match.triggerAtMs = triggerAtMs;
        match.topic = topic;
      }
      continue;
    }

    list.push({
      id: `ev_${eventAtMs}_${Math.abs(Math.floor(random() * 1e6))}`,
      topic,
      eventAt,
      eventAtMs,
      triggerAtMs,
      status: "pending",
      createdAt: nowMs,
    });
  }

  list.sort((a, b) => a.eventAtMs - b.eventAtMs);
  return list.slice(-MAX_CONTACT_EVENTS);
}

/** Formatea eventos pendientes o diferidos de un contacto para inyectarlos en `buildSystemPrompt`. */
export function formatPendingEventsBlock(events = [], nowMs = Date.now(), timezone = DEFAULT_TIMEZONE) {
  if (!Array.isArray(events) || !events.length) return "";
  const pending = events.filter((e) => e?.status === "pending" && e.eventAtMs > nowMs - HOUR);
  const deferred = events.filter((e) => e?.status === "deferred" && nowMs - e.eventAtMs <= 30 * HOUR);
  if (!pending.length && !deferred.length) return "";

  const lines = [];
  if (pending.length) {
    lines.push("Planes próximos que te contó esta persona (ya los sabés, no se los vuelvas a preguntar de cero):");
    for (const ev of pending) {
      const dt = localDateTime(ev.eventAtMs, timezone);
      lines.push(`- [${dt.dateLabel} ${dt.timeLabel}] ${ev.topic}`);
    }
  }
  if (deferred.length) {
    lines.push("Planes recientes de los que no llegaste a preguntarle antes (si viene al caso ahora que volvió a escribir, preguntale con naturalidad qué onda o cómo le fue):");
    for (const ev of deferred) {
      const dt = localDateTime(ev.eventAtMs, timezone);
      lines.push(`- [${dt.dateLabel} ${dt.timeLabel}] ${ev.topic}`);
    }
  }
  return `\n${lines.join("\n")}\n`;
}

/**
 * Planificador persistente de eventos por contacto.
 * A diferencia de `followup.js`, rehidrata desde `store` al iniciar el bot para sobrevivir reinicios del proceso.
 */
export function createEventScheduler({
  store,                       // { get(id), set(id, events), listContacts() }
  getConfig,
  canSend,                     // (contactId) => boolean: contacto activo, sin pausa global/individual/manual
  isConnected = () => true,    // () => boolean: conexión de la red abierta
  canInitiate = () => true,    // (contactId) => boolean: ej. ventana de 24 h en Instagram
  isConversingNow = () => false, // (contactId) => boolean: están hablando en este mismo instante
  send,                        // async (contactId, event) => void
  onDeferred = () => {},       // (contactId, event) => void: ej. fuera de ventana de 24 h en Instagram
  onError = () => {},
  now = () => Date.now(),
  random = Math.random,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const timers = new Map(); // `${contactId}::${eventId}` -> timer

  const timerKey = (contactId, eventId) => `${contactId}::${eventId}`;

  function clearOne(key) {
    const t = timers.get(key);
    if (t !== undefined) {
      clearTimer(t);
      timers.delete(key);
    }
  }

  function scheduleEvent(contactId, ev, customTargetMs) {
    const key = timerKey(contactId, ev.id);
    clearOne(key);
    if (ev.status !== "pending") return;
    const targetMs = customTargetMs ?? ev.triggerAtMs;
    const delay = Math.min(MAX_TIMEOUT_MS, Math.max(0, targetMs - now()));
    const timer = setTimer(() => {
      timers.delete(key);
      return fire(contactId, ev.id, targetMs).catch((e) => onError(contactId, e));
    }, delay);
    timer?.unref?.();
    timers.set(key, timer);
  }

  function updateStatus(contactId, eventId, status) {
    const list = store.get(contactId);
    const ev = list.find((x) => x.id === eventId);
    if (!ev) return null;
    ev.status = status;
    store.set(contactId, list);
    return ev;
  }

  async function fire(contactId, eventId, targetMs) {
    const nowMs = now();
    const list = store.get(contactId);
    const ev = list.find((x) => x.id === eventId);
    if (!ev || ev.status !== "pending") return;

    // Si el delay era mayor a MAX_TIMEOUT_MS, rearmamos por el tramo restante.
    if (targetMs - nowMs > 1000) return scheduleEvent(contactId, ev, targetMs);

    // Si el evento ya pasó hace rato (ej. servidor apagado), no mandamos un mensaje desfasado.
    if (nowMs > ev.eventAtMs + EXPIRE_AFTER_EVENT_MS) {
      updateStatus(contactId, eventId, "expired");
      return;
    }

    const cfg = getConfig();
    const quiet = cfg.followUp?.quietHours;
    const date = new Date(nowMs);
    if (isQuietHour(date, quiet)) {
      const wakeMs = nowMs + msUntilQuietEnd(date, quiet);
      if (wakeMs < ev.eventAtMs) return scheduleEvent(contactId, ev, wakeMs);
      updateStatus(contactId, eventId, "deferred");
      onDeferred(contactId, ev);
      return;
    }

    // Si están hablando ahora mismo, esperamos un poquito para no pisar la conversación en curso.
    if (isConversingNow(contactId) && nowMs + CONVERSING_GRACE_MS < ev.eventAtMs) {
      return scheduleEvent(contactId, ev, nowMs + CONVERSING_GRACE_MS);
    }

    // Si la red está temporalmente reconectando y todavía falta para el evento, reintentamos en unos minutos.
    if (!isConnected()) {
      if (nowMs + RETRY_DISCONNECTED_MS < ev.eventAtMs + 30 * MIN) {
        return scheduleEvent(contactId, ev, nowMs + RETRY_DISCONNECTED_MS);
      }
      updateStatus(contactId, eventId, "deferred");
      onDeferred(contactId, ev);
      return;
    }

    // Contacto desactivado o pausado: no escribimos por iniciativa propia.
    if (!canSend(contactId)) {
      updateStatus(contactId, eventId, "deferred");
      return;
    }

    // Ventana de plataforma cerrada (ej. >24 h en Instagram): no falla, lo difiere para cuando vuelva a escribir.
    if (!canInitiate(contactId)) {
      updateStatus(contactId, eventId, "deferred");
      onDeferred(contactId, ev);
      return;
    }

    try {
      await send(contactId, ev);
      updateStatus(contactId, eventId, "sent");
    } catch (e) {
      if (e?.name === "OutsideWindowError" || /24\s*h/i.test(String(e?.message || ""))) {
        updateStatus(contactId, eventId, "deferred");
        onDeferred(contactId, ev);
        return;
      }
      updateStatus(contactId, eventId, "deferred");
      onError(contactId, e);
    }
  }

  function syncContact(contactId) {
    const prefix = `${contactId}::`;
    for (const key of [...timers.keys()]) {
      if (key.startsWith(prefix)) clearOne(key);
    }
    for (const ev of store.get(contactId)) {
      if (ev.status === "pending") scheduleEvent(contactId, ev);
    }
  }

  function upsertExtracted(contactId, extracted, nowMs = now(), timezone = getConfig().timezone || DEFAULT_TIMEZONE) {
    const next = reconcileExtractedEvents({
      current: store.get(contactId),
      extracted,
      nowMs,
      timezone,
      random,
    });
    store.set(contactId, next);
    syncContact(contactId);
    return next;
  }

  /** Cuando el contacto vuelve a hablar y le contestamos, los eventos diferidos que ya se mostraron se dan por atendidos. */
  function markDeferredSeen(contactId) {
    const list = store.get(contactId);
    let changed = false;
    for (const ev of list) {
      if (ev.status === "deferred") {
        ev.status = "resolved";
        changed = true;
      }
    }
    if (changed) store.set(contactId, list);
  }

  function cancelContact(contactId) {
    const prefix = `${contactId}::`;
    for (const key of [...timers.keys()]) {
      if (key.startsWith(prefix)) clearOne(key);
    }
  }

  function hydrate() {
    for (const contactId of store.listContacts()) syncContact(contactId);
  }

  function stop() {
    for (const key of [...timers.keys()]) clearOne(key);
  }

  return {
    hydrate,
    stop,
    syncContact,
    upsertExtracted,
    markDeferredSeen,
    cancelContact,
    hasPending: (contactId) => store.get(contactId).some((e) => e.status === "pending"),
  };
}
