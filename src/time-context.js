// Contexto horario y temporal: le dice al modelo qué fecha y hora es, anota saltos temporales en el historial
// y corrige saludos que no corresponden a esa hora.
export const DEFAULT_TIMEZONE = "America/Argentina/Buenos_Aires";
export const DAY_CUTOFF_HOUR = 5; // el "día conversacional" corta a las 05:00 (00:00–04:59 sigue siendo el día anterior)

const DAY_NAMES = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const SHORT_DAYS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const WEEKDAY_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const GAP_ANNOTATE_MS = 30 * 60_000; // si pasan >= 30 min entre mensajes del mismo día, se anota la nueva hora

// Franjas (hora local, 0-23) en las que cada saludo es natural. Fuera de ellas se considera un error.
const GREETINGS = [
  { id: "dia", label: "buen día", re: /\bbuen(?:os)?\s+d[ií]as?\b/i, hours: (h) => h >= 5 && h < 14 },
  { id: "tarde", label: "buenas tardes", re: /\bbuenas\s+tardes?\b/i, hours: (h) => h >= 12 && h < 21 },
  { id: "noche", label: "buenas noches", re: /\bbuenas\s+noches?\b/i, hours: (h) => h >= 19 || h < 6 },
];

export function validTimezone(tz) {
  if (!tz) return DEFAULT_TIMEZONE;
  try { new Intl.DateTimeFormat("es-AR", { timeZone: tz }); return tz; } catch { return DEFAULT_TIMEZONE; }
}

const pad = (n) => String(n).padStart(2, "0");

// Fecha y hora local completas para un instante (ms) y una zona horaria IANA.
export function localDateTime(nowMs, timezone = DEFAULT_TIMEZONE) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: validTimezone(timezone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(new Date(nowMs));
  const get = (type) => parts.find((p) => p.type === type)?.value;
  const year = Number(get("year"));
  const month = Number(get("month"));
  const day = Number(get("day"));
  const hour = Number(get("hour"));
  const minute = Number(get("minute"));
  const weekday = WEEKDAY_EN.indexOf(get("weekday"));
  return {
    year,
    month,
    day,
    hour,
    minute,
    weekday,
    dateKey: `${year}-${pad(month)}-${pad(day)}`,
    dateLabel: `${pad(day)}/${pad(month)}/${year}`,
    timeLabel: `${pad(hour)}:${pad(minute)}`,
    dayName: DAY_NAMES[weekday],
    shortDay: SHORT_DAYS[weekday],
  };
}

// Hora local {hour, minute, weekday} para un instante (ms) y una zona horaria IANA.
export function localTime(nowMs, timezone = DEFAULT_TIMEZONE) {
  const { hour, minute, weekday } = localDateTime(nowMs, timezone);
  return { hour, minute, weekday };
}

export function dayPart(hour) {
  if (hour < 6) return "madrugada";
  if (hour < 12) return "mañana";
  if (hour < 14) return "mediodía";
  if (hour < 20) return "tarde";
  return "noche";
}

// Suma días calendario a una clave "YYYY-MM-DD" y devuelve otra clave "YYYY-MM-DD".
export function addDaysKey(dateKey, days) {
  const m = String(dateKey || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

// Convierte "YYYY-MM-DD HH:MM" (o "YYYY-MM-DDTHH:MM") interpretado en `timezone` a timestamp UTC (ms).
export function parseLocalDateTime(value, timezone = DEFAULT_TIMEZONE) {
  const m = String(value ?? "").trim().match(/^(\d{4})-(\d{2})-(\d{2})[T\s]+([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) return null;
  const [, ys, ms, ds, hs, mins] = m;
  const year = Number(ys), month = Number(ms), day = Number(ds), hour = Number(hs), minute = Number(mins);
  const desiredUtc = Date.UTC(year, month - 1, day, hour, minute);
  const tz = validTimezone(timezone);
  // Dos iteraciones resuelven cualquier offset IANA (incluyendo cambios de horario de verano).
  let guess = desiredUtc;
  for (let i = 0; i < 2; i++) {
    const got = localDateTime(guess, tz);
    const gotAsUtc = Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute);
    guess -= (gotAsUtc - desiredUtc);
  }
  const check = localDateTime(guess, tz);
  if (check.year !== year || check.month !== month || check.day !== day) return null;
  return guess;
}

// Tiempo transcurrido legible para que el modelo no tenga que restar horas mentalmente (solo entre 15 min y < 24 h).
export function formatElapsed(elapsedMs) {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 15 * 60_000 || elapsedMs >= 24 * 60 * 60_000) return "";
  const totalMin = Math.round(elapsedMs / 60_000);
  if (totalMin < 60) return `hace ${totalMin} min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h < 3 && m >= 15) return `hace ${h} h ${m} min`;
  return `hace ${Math.round(totalMin / 60)} h`;
}

// Etiqueta legible relativa a `nowMs` (ej. "Hoy 10:05", "Hoy 18:00, hace 5 h", "Ayer jue 03/12/2026 18:20").
export function formatRelativeStamp(tsMs, nowMs, timezone = DEFAULT_TIMEZONE) {
  const dt = localDateTime(tsMs, timezone);
  const today = localDateTime(nowMs, timezone);
  if (dt.dateKey === today.dateKey) {
    const elapsed = formatElapsed(nowMs - tsMs);
    return elapsed ? `Hoy ${dt.timeLabel}, ${elapsed}` : `Hoy ${dt.timeLabel}`;
  }
  if (dt.dateKey === addDaysKey(today.dateKey, -1)) return `Ayer ${dt.shortDay} ${dt.dateLabel} ${dt.timeLabel}`;
  return `${dt.shortDay} ${dt.dateLabel} ${dt.timeLabel}`;
}

// Prepara los mensajes del historial para el LLM:
// - Limpia campos internos (`ts`, `manual`) para que viajen solo `{ role, content }`.
// - En los mensajes `user` con `ts`, antepone `[Enviado: ...]` cuando cambia el día o hay un salto >= 30 min.
//   Nunca toca el texto de `assistant` para que el modelo no imite etiquetas de hora al responder.
export function formatHistoryForModel(history = [], nowMs = Date.now(), timezone = DEFAULT_TIMEZONE) {
  let lastDateKey = null;
  let lastTs = null;
  return history.map((m) => {
    const clean = { role: m.role, content: m.content };
    if (!Number.isFinite(m.ts)) return clean;
    const dt = localDateTime(m.ts, timezone);
    const dayChanged = dt.dateKey !== lastDateKey;
    const bigGap = lastTs === null || Math.abs(m.ts - lastTs) >= GAP_ANNOTATE_MS;
    lastDateKey = dt.dateKey;
    lastTs = m.ts;
    if (m.role === "user" && (dayChanged || bigGap)) {
      const stamp = formatRelativeStamp(m.ts, nowMs, timezone);
      return { role: "user", content: `[Enviado: ${stamp}]\n${m.content}` };
    }
    return clean;
  });
}

// Clave de "día conversacional" ("YYYY-MM-DD"): antes de `cutoffHour` (por defecto 05:00) pertenece al día anterior,
// para no cortar charlas de madrugada a medianoche y sí iniciar hilo nuevo al despertar.
export function conversationDayKey(tsMs, timezone = DEFAULT_TIMEZONE, cutoffHour = DAY_CUTOFF_HOUR) {
  const dt = localDateTime(tsMs, timezone);
  return dt.hour < cutoffHour ? addDaysKey(dt.dateKey, -1) : dt.dateKey;
}

// Separa el historial en mensajes del día conversacional actual (`current`) y anteriores (`previous`).
// Los mensajes sin `ts` se conservan en `current` para mantener compatibilidad con historiales sin fecha.
export function splitHistoryByConversationDay(history = [], nowMs = Date.now(), timezone = DEFAULT_TIMEZONE, cutoffHour = DAY_CUTOFF_HOUR) {
  const todayConvKey = conversationDayKey(nowMs, timezone, cutoffHour);
  const current = [];
  const previous = [];
  for (const m of history) {
    if (!Number.isFinite(m.ts) || conversationDayKey(m.ts, timezone, cutoffHour) === todayConvKey) {
      current.push(m);
    } else {
      previous.push(m);
    }
  }
  return { current, previous, newDay: previous.length > 0 };
}

// Bloque pasivo con el cierre de la charla anterior (antes de las 05:00) para el system prompt:
// permite recordar asuntos importantes abiertos (ej. dolor de panza) sin arrastrar el hilo trivial de ayer.
export function previousDayContextBlock(previous = [], nowMs = Date.now(), timezone = DEFAULT_TIMEZONE, { maxMessages = 8, currentCount = 0 } = {}) {
  if (!previous.length || currentCount > 6) return "";
  const recent = previous.slice(-maxMessages);
  const lines = recent.map((m) => {
    const stamp = Number.isFinite(m.ts) ? `[${formatRelativeStamp(m.ts, nowMs, timezone)}] ` : "";
    const who = m.role === "assistant" ? "Vos" : "Contacto";
    const snippet = String(m.content || "")
      .replace(/^\[Enviado:[^\]]*\]\s*/gim, "")
      .replace(/^\[\d+\]\s*/gm, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160);
    return snippet ? `- ${stamp}${who}: ${snippet}` : "";
  }).filter(Boolean);
  if (!lines.length) return "";
  return `\nContexto de la charla anterior (antes de las 05:00 — hilo YA CERRADO, solo referencia):\n${lines.join("\n")}\nEmpezó un día nuevo: NO sigas ni contestes temas triviales de ese hilo anterior. Mencioná algo de ahí ÚNICAMENTE si quedó algo importante abierto (ej. salud, dolor de panza, malestar, un problema o un evento de hoy) para preguntar naturalmente cómo siguió, o si la otra persona vuelve a sacar el tema ahora.\n`;
}

// Resume lo que YA se habló en el día conversacional actual para que el modelo no pregunte dos veces lo mismo hoy.
export function todaySummaryBlock(history = [], nowMs = Date.now(), timezone = DEFAULT_TIMEZONE) {
  const timed = history.filter((m) => Number.isFinite(m.ts));
  if (!timed.length) return "";
  const today = localDateTime(nowMs, timezone);
  const todayConvKey = conversationDayKey(nowMs, timezone);
  const todaysMsgs = timed.filter((m) => conversationDayKey(m.ts, timezone) === todayConvKey);
  if (!todaysMsgs.length) return "";
  // Excluimos el último mensaje entrante (que es al que está por contestar ahora mismo).
  const lastIdx = todaysMsgs.at(-1) === history.at(-1) && todaysMsgs.at(-1)?.role === "user"
    ? todaysMsgs.length - 1
    : todaysMsgs.length;
  const priorToday = todaysMsgs.slice(0, lastIdx).slice(-12);
  if (!priorToday.length) return "";
  const lines = priorToday.map((m) => {
    const { timeLabel } = localDateTime(m.ts, timezone);
    const elapsed = formatElapsed(nowMs - m.ts);
    const who = m.role === "assistant" ? "Vos" : "Contacto";
    const snippet = String(m.content || "").replace(/^\[\d+\]\s*/gm, "").replace(/\s+/g, " ").trim().slice(0, 140);
    return `- [${elapsed ? `${timeLabel}, ${elapsed}` : timeLabel}] ${who}: ${snippet}`;
  });
  return `\nLo que ya hablaron HOY (${today.dayName} ${today.dateLabel}) antes de este mensaje — NO vuelvas a hacer preguntas que ya hiciste hoy ni repitas lo mismo; prestá atención a cuánto tiempo pasó ("hace X h") y no asumas que actividades de hace horas siguen pasando ahora:\n${lines.join("\n")}\n`;
}

// Bloque para el system prompt.
export function timeBlock(nowMs, timezone) {
  const { hour, minute, weekday, dateLabel } = localDateTime(nowMs, timezone);
  const part = dayPart(hour);
  const sleeping = part === "madrugada" ? " Es de madrugada: no digas que salís, vas a la facultad o al trabajo, ni nada que no se haga a esa hora." : "";
  const normalAwake = hour >= 20 || hour === 0
    ? ' Antes de la 01:00 es horario normal para estar despierto: NO preguntes "¿todavía despierto?" ni "¿qué hacés despierto a esta hora?".'
    : "";
  return `Ahora son las ${pad(hour)}:${pad(minute)} (${part}) del ${DAY_NAMES[weekday]} ${dateLabel}. Saludá y hablá acorde a esta hora y fecha: no digas "buen día" si no es de mañana ni "buenas noches" si no es de noche, y no menciones actividades que no corresponden a esta hora.${sleeping}${normalAwake}`;
}

// Devuelve el saludo que no corresponde a la hora (ej. "buenas noches" a las 12), o null si está bien.
export function wrongGreeting(text, hour) {
  const bad = GREETINGS.find((g) => g.re.test(text) && !g.hours(hour));
  return bad ? bad.label : null;
}

// Saludo correcto para una hora (el más natural de la franja).
export function greetingFor(hour) {
  if (hour >= 5 && hour < 12) return "buen día";
  if (hour >= 12 && hour < 20) return "buenas tardes";
  return "buenas noches";
}

// Reemplaza los saludos que no corresponden a la hora por el correcto (último recurso tras los reintentos).
export function fixGreetings(text, hour) {
  const right = greetingFor(hour);
  return GREETINGS.reduce((t, g) => (g.re.test(t) && !g.hours(hour) ? t.replace(new RegExp(g.re.source, "gi"), right) : t), text);
}
