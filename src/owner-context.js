// Contexto temporal propio ("Tu semana / hoy"): guarda novedades puntuales y excepciones a la rutina base
// (ej. "el lunes fui al gimnasio en vez de martes y jueves"), aisladas por red (<ns>:style/week) y con vencimiento.
import { addDaysKey } from "./time-context.js";

export const MAX_OWNER_WEEK = 10;
export const DEFAULT_OWNER_TTL_DAYS = 7;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function formatDateBr(dateKey) {
  const [y, m, d] = String(dateKey || "").split("-");
  return y && m && d ? `${d}/${m}/${y}` : dateKey;
}

/**
 * Normaliza una lista (o texto multilínea) de novedades propias de la semana, deduplica y descarta vencidas.
 * Cada ítem: { date: "YYYY-MM-DD", summary: string, expiresAt: "YYYY-MM-DD", source: "auto" | "manual" }.
 */
export function normalizeOwnerWeek(input, { nowDateKey = "", defaultDateKey = "", defaultSource = "auto", max = MAX_OWNER_WEEK, defaultTtlDays = DEFAULT_OWNER_TTL_DAYS } = {}) {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(/\r?\n/).map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim()).filter(Boolean)
      : [];

  const baseDate = DATE_RE.test(defaultDateKey) ? defaultDateKey : (DATE_RE.test(nowDateKey) ? nowDateKey : "");
  const cleaned = [];

  for (const item of rawList) {
    const obj = typeof item === "string" ? { summary: item, source: "manual" } : item;
    if (!obj || typeof obj !== "object") continue;
    const summary = String(obj.summary ?? obj.text ?? obj.fact ?? "").replace(/\s+/g, " ").trim().slice(0, 180);
    if (!summary || summary.length < 3 || /^ninguno\.?$|^nada\.?$/i.test(summary)) continue;
    const date = DATE_RE.test(obj.date) ? obj.date : baseDate;
    if (!date) continue;
    const ttl = Math.min(30, Math.max(1, Number(obj.ttlDays) || defaultTtlDays));
    const expiresAt = DATE_RE.test(obj.expiresAt) ? obj.expiresAt : addDaysKey(date, ttl);
    if (DATE_RE.test(nowDateKey) && expiresAt < nowDateKey) continue;
    const source = obj.source === "manual" ? "manual" : defaultSource;
    cleaned.push({ date, summary, expiresAt, source });
  }

  cleaned.sort((a, b) => a.date.localeCompare(b.date));
  const dedup = [];
  const seen = new Set();
  for (const entry of cleaned) {
    const key = `${entry.date}|${entry.summary.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push(entry);
  }
  return dedup.slice(-max);
}

/** Fusiona las novedades semanales vigentes con nuevas entradas extraídas sin perder las cargadas a mano. */
export function mergeOwnerWeek(current = [], incoming = [], { nowDateKey = "" } = {}) {
  const activeCurrent = normalizeOwnerWeek(current, { nowDateKey, defaultDateKey: nowDateKey });
  const activeIncoming = normalizeOwnerWeek(incoming, { nowDateKey, defaultDateKey: nowDateKey, defaultSource: "auto" });
  return normalizeOwnerWeek([...activeCurrent, ...activeIncoming], { nowDateKey, defaultDateKey: nowDateKey });
}

/** Bloque para `buildSystemPrompt` debajo de "Datos sobre vos". */
export function formatOwnerWeekBlock(items = []) {
  const list = Array.isArray(items) ? items.filter((w) => w?.summary) : [];
  if (!list.length) return "";
  const lines = list.map((w) => `- [${formatDateBr(w.date)}] ${w.summary}`);
  return `\nTu semana / hoy (novedades y cambios puntuales reales tuyos; si algo acá contradice tu rutina habitual de arriba, priorizá SIEMPRE esto):\n${lines.join("\n")}\n`;
}
