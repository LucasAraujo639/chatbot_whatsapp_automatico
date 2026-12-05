// Formato de salida del modelo: mensajes separados por una línea "---".
// Cada mensaje puede empezar con "[N]" = responde (cita) al mensaje N del contacto.
const SEPARATOR = /\r?\n[ \t]*---[ \t]*\r?\n/;
const REPLY_LINE_SPLIT = /\r?\n(?=[ \t]*\[\d+\]\s+)/;
const TIME_ECHO_TAG = /^\[Enviado:[^\]]*\]\s*/i;
const REPLY_TAG = /^\[(\d+)\]\s*/;
export const NO_REPLY_RE = /^\s*\[?NO_REPLY\]?\s*$/i;
export const IGNORE_USER_RE = /\s*\[IGNORE_USER\]\s*/gi;
export const hasIgnoreUserTag = (text) => /\[IGNORE_USER\]/i.test(String(text ?? ""));
export const stripIgnoreUserTag = (text) => String(text ?? "").replace(IGNORE_USER_RE, " ");

// Limpia rastros típicos de LLM (markdown, comillas envolventes, viñetas, guiones largos y punto final robótico en chat informal).
export function humanizeText(text, { replyStyle = "informal" } = {}) {
  let out = String(text ?? "").replace(/\s*\r?\n+\s*/g, " ").trim();
  if (!out) return "";
  // Quita comillas que envuelven todo el mensaje (ej. "hola todo bien")
  if ((out.startsWith('"') && out.endsWith('"')) || (out.startsWith("“") && out.endsWith("”"))) {
    const inner = out.slice(1, -1).trim();
    if (inner && !inner.includes('"')) out = inner;
  }
  // Quita markdown inline (**negrita**, __subrayado__, `código`) y viñetas al inicio
  out = out
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^[-•*]\s+/, "");
  if (replyStyle !== "formal") {
    out = out.replace(/\s*[—–]\s*/g, ", ");
  }
  // En chat informal, un punto final solitario en un mensaje corto delata IA (respeta "..." y abreviaturas/números).
  if (replyStyle === "informal" && out.length <= 90 && /[^.\d]\.$/.test(out) && !/\b(?:etc|hs|min|seg|aprox|sr|sra|dr|dra)\.$/i.test(out)) {
    out = out.slice(0, -1);
  }
  return out.replace(/\s{2,}/g, " ").trim();
}

export function parseReply(text, incomingCount = 0, opts = {}) {
  const cleaned = stripIgnoreUserTag(text);
  if (NO_REPLY_RE.test(cleaned)) return [];
  const chunks = cleaned
    .split(SEPARATOR)
    .flatMap((chunk) => (incomingCount > 0 ? chunk.split(REPLY_LINE_SPLIT) : [chunk]));
  return chunks
    .map((raw) => raw.trim().replace(TIME_ECHO_TAG, "").trim())
    .filter(Boolean)
    .map((raw) => {
      const tag = raw.match(REPLY_TAG);
      const n = tag ? Number(tag[1]) : null;
      const body = humanizeText(tag ? raw.replace(REPLY_TAG, "") : raw, opts);
      return { text: body, replyTo: n && n >= 1 && n <= incomingCount ? n : null };
    })
    .filter((p) => p.text);
}

// Mensajes del contacto numerados para que el modelo pueda citarlos. Con uno solo no hace falta.
export const formatIncoming = (texts) => (texts.length > 1 ? texts.map((t, i) => `[${i + 1}] ${t}`).join("\n") : texts[0] ?? "");

// Para guardar en el historial: sin marcadores de cita (los números solo valen para el lote actual).
export const plainText = (parts) => parts.map((p) => p.text).join("\n---\n");
