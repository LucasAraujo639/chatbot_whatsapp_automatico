// Memoria por contacto y contexto temporal en segundo plano:
// extrae en una sola pasada hechos duraderos (`facts`), episodios recientes con fecha y vencimiento (`episodes`),
// cambios temporales de tu propia rutina (`ownerWeek`) y planes futuros agendables (`upcomingEvents`).
import { DEFAULT_TIMEZONE, localDateTime, addDaysKey } from "./time-context.js";
import { normalizeOwnerWeek, mergeOwnerWeek } from "./owner-context.js";

export const MAX_MEMORY_FACTS = 20;
export const MAX_EPISODES = 15;
export const DEFAULT_EPISODE_TTL_DAYS = 14;
export const DEFAULT_MEMORY_EVERY = 4;
export const DEFAULT_MEMORY_IDLE_MS = 3 * 60_000;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Normaliza, deduplica y limita una lista de hechos duraderos de memoria. */
export function normalizeFacts(input) {
  const raw = Array.isArray(input) ? input : String(input || "").split(/\r?\n/);
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const clean = String(item ?? "")
      .replace(/^[-*•\d.)\s]+/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!clean || clean.length < 3 || /^ninguno\.?$|^nada\.?$/i.test(clean)) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean.slice(0, 140));
    if (out.length >= MAX_MEMORY_FACTS) break;
  }
  return out;
}

/**
 * Normaliza, deduplica, ordena y filtra episodios vencidos.
 * Cada episodio: { date: "YYYY-MM-DD", time?: "HH:MM", summary: string, expiresAt: "YYYY-MM-DD" }.
 */
export function normalizeEpisodes(input, { nowDateKey = "", defaultDateKey = "", max = MAX_EPISODES, defaultTtlDays = DEFAULT_EPISODE_TTL_DAYS } = {}) {
  if (!Array.isArray(input)) return [];
  const baseDate = DATE_RE.test(defaultDateKey) ? defaultDateKey : (DATE_RE.test(nowDateKey) ? nowDateKey : "");
  const cleaned = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const summary = String(raw.summary ?? raw.fact ?? "").replace(/\s+/g, " ").trim().slice(0, 180);
    if (!summary || summary.length < 3) continue;
    const date = DATE_RE.test(raw.date) ? raw.date : baseDate;
    if (!date) continue;
    const time = TIME_RE.test(String(raw.time ?? "").trim()) ? String(raw.time).trim() : "";
    const ttl = Math.min(60, Math.max(1, Number(raw.ttlDays) || defaultTtlDays));
    const expiresAt = DATE_RE.test(raw.expiresAt) ? raw.expiresAt : addDaysKey(date, ttl);
    if (DATE_RE.test(nowDateKey) && expiresAt < nowDateKey) continue;
    cleaned.push({ date, ...(time && { time }), summary, expiresAt });
  }
  // Orden cronológico; al deduplicar se conserva el último si se repitió, y nos quedamos con los más recientes.
  cleaned.sort((a, b) => `${a.date} ${a.time || "99:99"}`.localeCompare(`${b.date} ${b.time || "99:99"}`));
  const dedup = [];
  const seen = new Set();
  for (const ep of cleaned) {
    const key = `${ep.date}|${ep.summary.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push(ep);
  }
  return dedup.slice(-max);
}

/** Formatea un episodio para mostrar en el prompt ("02/12/2026 10:00: Comió milanesas..."). */
export function formatEpisodeLine(ep) {
  const [y, m, d] = String(ep.date || "").split("-");
  const dateStr = y && m && d ? `${d}/${m}/${y}` : ep.date;
  return `[${dateStr}${ep.time ? ` ${ep.time}` : ""}] ${ep.summary}`;
}

const EXTRACT_FACTS_SYSTEM = `Sos un extractor de memoria para un chat. Tu único trabajo es mantener una lista corta de hechos DURADEROS sobre la otra persona (el "user"), basados únicamente en lo que ella misma dijo o se confirmó en la charla.
Incluí solo datos útiles a futuro: nombre/apodo, ciudad o barrio, edad, trabajo/estudio, equipo de fútbol, gustos/hobbies, horarios habituales, si ya compró algo o qué le interesa.
NO incluyas cosas pasajeras (ej. "está comiendo", "dijo hola", "tiene sueño hoy"), ni suposiciones, ni datos del asistente.
Devolvé únicamente la lista actualizada (máximo ${MAX_MEMORY_FACTS} líneas), una línea por hecho empezando con "- ", en español y bien concisa. Si no hay hechos duraderos, devolvé exactamente "NINGUNO".`;

/** Pide al modelo actualizar únicamente la lista de hechos duraderos (API clásica compatible). */
export async function extractContactMemory({ currentFacts = [], history = [], provider, chat }) {
  if (!history.length) return normalizeFacts(currentFacts);
  const transcript = history
    .slice(-16)
    .map((m) => `${m.role === "user" ? "Contacto" : "Yo"}: ${m.content}`)
    .join("\n");
  const current = currentFacts.length
    ? `Hechos guardados hasta ahora:\n${currentFacts.map((f) => `- ${f}`).join("\n")}\n\n`
    : "";
  const prompt = `${current}Charla reciente:\n${transcript}\n\nDevolvé la lista actualizada de hechos duraderos sobre el Contacto (combinando los previos que sigan vigentes con los nuevos):`;
  const raw = await chat({ ...provider, maxTokens: Math.max(provider?.maxTokens ?? 200, 300), temperature: 0.2 }, EXTRACT_FACTS_SYSTEM, [{ role: "user", content: prompt }]);
  return normalizeFacts(raw);
}

const EXTRACT_TEMPORAL_SYSTEM = `Sos un extractor de memoria y agenda para un chat. Leés la charla reciente con sus fechas/horas y devolvés ÚNICAMENTE un objeto JSON válido (sin texto extra ni bloques markdown) con estas claves:
{
  "facts": ["hechos duraderos del Contacto: ciudad, edad, trabajo, gustos, rutinas fijas..."],
  "episodes": [
    { "date": "YYYY-MM-DD", "time": "HH:MM", "summary": "hecho puntual o cotidiano importante que el Contacto contó o vivió ese día (ej. comió milanesas a las 10am, rindió un examen, fue al médico)", "ttlDays": 14 }
  ],
  "ownerWeek": [
    { "date": "YYYY-MM-DD", "summary": "actividad puntual o cambio de rutina que YO dije haber hecho o tener esta semana (ej. fui al gimnasio un lunes cambiando la rutina habitual)", "ttlDays": 7 }
  ],
  "upcomingEvents": [
    { "eventAt": "YYYY-MM-DD HH:MM", "leadMinutes": 50, "topic": "plan concreto con hora futura que el Contacto dijo que va a hacer (ej. ir al supermercado)", "cancelled": false }
  ]
}
Reglas estrictas:
- Basate SOLO en lo dicho explícitamente. No inventes ni supongas.
- En "episodes" guardá cosas concretas dignas de recordar en los próximos días (qué comió si fue llamativo o con hora, adónde fue, qué le pasó ese día, y especialmente estados de salud/ánimo o asuntos abiertos con los que terminó la charla, ej. "se fue a dormir con dolor de panza", "tenía fiebre", "estaba nerviosa por un examen"), con la fecha exacta en que ocurrió según los timestamps y lo que dijo (ej. si el 2026-12-03 dijo "ayer", la fecha es 2026-12-02). No guardes saludos vacíos ("dijo hola"). Omití "time" si no se sabe la hora.
- En "ownerWeek" incluí solo hechos puntuales o cambios de rutina que YO afirmé sobre mi día/semana (especialmente si contradicen o amplían "Mis datos base").
- En "upcomingEvents" incluí planes futuros del Contacto que tengan día y hora aproximada posterior al momento actual (ej. "mañana a las 4 de la tarde voy al super" -> eventAt del día siguiente "16:00", leadMinutes entre 30 y 60 para preguntarle un rato antes). Si el Contacto canceló un plan previo, devolvelo con "cancelled": true.
- Conservá de las listas previas todo lo que siga vigente y sumá o actualizá lo nuevo.`;

function formatTimedTranscript(history, timezone) {
  return history.slice(-16).map((m) => {
    const who = m.role === "user" ? "Contacto" : (m.manual ? "Yo (escrito a mano)" : "Yo");
    const stamp = Number.isFinite(m.ts)
      ? (() => { const d = localDateTime(m.ts, timezone); return `[${d.dateKey} ${d.timeLabel} ${d.dayName}] `; })()
      : "";
    const text = String(m.content ?? "").replace(/^\[Enviado:[^\]]*\]\s*/gim, "").trim();
    return `${stamp}${who}: ${text}`;
  }).join("\n");
}

function parseJsonBlock(raw) {
  const text = String(raw ?? "").trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(candidate.slice(start, end + 1)); } catch { return null; }
}

/**
 * Extrae en una sola llamada hechos permanentes, episodios fechados, cambios propios de la semana y eventos futuros.
 * Si el modelo devuelve texto plano en vez de JSON, degrada con seguridad actualizando `facts` sin perder lo demás.
 */
export async function extractTemporalSnapshot({
  currentFacts = [],
  currentEpisodes = [],
  currentOwnerWeek = [],
  currentEvents = [],
  about = "",
  history = [],
  nowMs = Date.now(),
  timezone = DEFAULT_TIMEZONE,
  provider,
  chat,
}) {
  const nowDt = localDateTime(nowMs, timezone);
  const activeEpisodes = normalizeEpisodes(currentEpisodes, { nowDateKey: nowDt.dateKey });
  const activeOwnerWeek = normalizeOwnerWeek(currentOwnerWeek, { nowDateKey: nowDt.dateKey, defaultDateKey: nowDt.dateKey });
  if (!history.length) {
    return {
      facts: normalizeFacts(currentFacts),
      episodes: activeEpisodes,
      ownerWeek: activeOwnerWeek,
      upcomingEvents: currentEvents,
    };
  }

  const sections = [
    `Momento actual: ${nowDt.dayName} ${nowDt.dateKey} ${nowDt.timeLabel} (${timezone}).`,
    about.trim() ? `Mis datos base ("Datos sobre mí"):\n${about.trim()}` : "",
    currentFacts.length ? `Hechos duraderos previos del Contacto:\n${currentFacts.map((f) => `- ${f}`).join("\n")}` : "",
    activeEpisodes.length ? `Episodios recientes previos del Contacto:\n${JSON.stringify(activeEpisodes)}` : "",
    activeOwnerWeek.length ? `Mis novedades de la semana previas:\n${JSON.stringify(activeOwnerWeek)}` : "",
    currentEvents.length ? `Planes futuros pendientes previos del Contacto:\n${JSON.stringify(currentEvents)}` : "",
    `Charla reciente:\n${formatTimedTranscript(history, timezone)}`,
    "Devolvé el JSON actualizado:",
  ].filter(Boolean).join("\n\n");

  const raw = await chat(
    { ...provider, maxTokens: Math.max(provider?.maxTokens ?? 200, 600), temperature: 0.15 },
    EXTRACT_TEMPORAL_SYSTEM,
    [{ role: "user", content: sections }],
  );

  const parsed = parseJsonBlock(raw);
  if (!parsed || typeof parsed !== "object") {
    return {
      facts: normalizeFacts(raw),
      episodes: activeEpisodes,
      ownerWeek: activeOwnerWeek,
      upcomingEvents: currentEvents,
    };
  }

  return {
    facts: Array.isArray(parsed.facts) ? normalizeFacts(parsed.facts) : normalizeFacts(currentFacts),
    episodes: Array.isArray(parsed.episodes)
      ? normalizeEpisodes([...activeEpisodes, ...parsed.episodes], { nowDateKey: nowDt.dateKey, defaultDateKey: nowDt.dateKey })
      : activeEpisodes,
    ownerWeek: Array.isArray(parsed.ownerWeek)
      ? mergeOwnerWeek(activeOwnerWeek, parsed.ownerWeek, { nowDateKey: nowDt.dateKey })
      : activeOwnerWeek,
    upcomingEvents: Array.isArray(parsed.upcomingEvents) ? parsed.upcomingEvents : currentEvents,
  };
}

/**
 * Actualizador automático en segundo plano:
 * - Corre al llegar a `every` intercambios seguidos con un contacto, O tras `idleMs` de silencio (para que una
 *   charla corta de 1 o 2 mensajes también guarde episodios y agenda sin esperar a 8 mensajes).
 * - Si solo se inyectan `readMemory`/`writeMemory`, usa el extractor liviano clásico; si se inyectan puertos
 *   temporales (`readEpisodes`/`writeEpisodes`, `readOwnerWeek`/`writeOwnerWeek`, `onEventsExtracted`), usa
 *   `extractTemporalSnapshot` en una única llamada al modelo.
 */
export function createMemoryUpdater({
  readMemory,
  writeMemory,
  readEpisodes,
  writeEpisodes,
  readAbout,
  readOwnerWeek,
  writeOwnerWeek,
  readEvents,
  onEventsExtracted,
  getConfig,
  chat,
  log = () => {},
  every = DEFAULT_MEMORY_EVERY,
  idleMs = DEFAULT_MEMORY_IDLE_MS,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const counts = new Map();
  const running = new Set();
  const idleTimers = new Map();
  const latestHistory = new Map();
  const hasTemporalPorts = Boolean(readEpisodes || writeEpisodes || readOwnerWeek || writeOwnerWeek || onEventsExtracted);

  function cancelIdle(id) {
    const t = idleTimers.get(id);
    if (t !== undefined) {
      clearTimer(t);
      idleTimers.delete(id);
    }
  }

  function runExtraction(id, snapshot) {
    if (running.has(id) || !snapshot?.length) return;
    const cfg = getConfig();
    if (!cfg.provider?.apiKey) return;
    cancelIdle(id);
    counts.set(id, 0);
    running.add(id);

    const timezone = cfg.timezone || DEFAULT_TIMEZONE;
    const nowMs = now();
    const task = hasTemporalPorts
      ? Promise.resolve().then(() => extractTemporalSnapshot({
          currentFacts: readMemory?.(id) ?? [],
          currentEpisodes: readEpisodes?.(id, localDateTime(nowMs, timezone).dateKey) ?? [],
          currentOwnerWeek: readOwnerWeek?.(localDateTime(nowMs, timezone).dateKey) ?? [],
          currentEvents: readEvents?.(id) ?? [],
          about: readAbout?.() ?? "",
          history: snapshot,
          nowMs,
          timezone,
          provider: cfg.provider,
          chat,
        })).then((res) => {
          writeMemory?.(id, res.facts);
          if (writeEpisodes) writeEpisodes(id, res.episodes, localDateTime(nowMs, timezone).dateKey);
          if (writeOwnerWeek && Array.isArray(res.ownerWeek)) writeOwnerWeek(res.ownerWeek, localDateTime(nowMs, timezone).dateKey);
          if (onEventsExtracted && Array.isArray(res.upcomingEvents)) onEventsExtracted(id, res.upcomingEvents, nowMs, timezone);
          const total = (res.facts?.length ?? 0) + (res.episodes?.length ?? 0);
          if (total) log("info", `Memoria actualizada (${res.facts.length} datos, ${res.episodes.length} episodios)`, id);
        })
      : Promise.resolve()
          .then(() => extractContactMemory({ currentFacts: readMemory(id), history: snapshot, provider: cfg.provider, chat }))
          .then((facts) => {
            writeMemory(id, facts);
            if (facts.length) log("info", `Memoria actualizada (${facts.length} datos)`, id);
          });

    return task
      .catch((e) => log("error", `No se pudo actualizar memoria: ${e.message || e}`, id))
      .finally(() => running.delete(id));
  }

  function onTurn(contactId, history) {
    const id = String(contactId ?? "");
    if (!id || !history?.length) return;
    const snapshot = history.slice(-16);
    latestHistory.set(id, snapshot);
    const n = (counts.get(id) ?? 0) + 1;
    counts.set(id, n);

    if (every > 0 && n >= every) {
      runExtraction(id, snapshot);
      return;
    }
    if (idleMs > 0) {
      cancelIdle(id);
      const timer = setTimer(() => {
        idleTimers.delete(id);
        return runExtraction(id, latestHistory.get(id));
      }, idleMs);
      timer?.unref?.();
      idleTimers.set(id, timer);
    }
  }

  function flushAll() {
    for (const id of [...idleTimers.keys()]) cancelIdle(id);
  }

  return { onTurn, stop: flushAll };
}
