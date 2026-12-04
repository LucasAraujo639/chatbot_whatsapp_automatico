// Formato de salida del modelo: mensajes separados por una línea "---".
// Cada mensaje puede empezar con "[N]" = responde (cita) al mensaje N del contacto.
const SEPARATOR = /\r?\n[ \t]*---[ \t]*\r?\n/;
const REPLY_LINE_SPLIT = /\r?\n(?=[ \t]*\[\d+\]\s+)/;
const TIME_ECHO_TAG = /^\[Enviado:[^\]]*\]\s*/i;
const REPLY_TAG = /^\[(\d+)\]\s*/;

export function parseReply(text, incomingCount = 0) {
  const chunks = text
    .split(SEPARATOR)
    .flatMap((chunk) => (incomingCount > 0 ? chunk.split(REPLY_LINE_SPLIT) : [chunk]));
  return chunks
    .map((raw) => raw.trim().replace(TIME_ECHO_TAG, "").trim())
    .filter(Boolean)
    .map((raw) => {
      const tag = raw.match(REPLY_TAG);
      const n = tag ? Number(tag[1]) : null;
      const body = (tag ? raw.replace(REPLY_TAG, "") : raw).replace(/\s*\r?\n+\s*/g, " ").trim();
      return { text: body, replyTo: n && n >= 1 && n <= incomingCount ? n : null };
    })
    .filter((p) => p.text);
}

// Mensajes del contacto numerados para que el modelo pueda citarlos. Con uno solo no hace falta.
export const formatIncoming = (texts) => (texts.length > 1 ? texts.map((t, i) => `[${i + 1}] ${t}`).join("\n") : texts[0] ?? "");

// Para guardar en el historial: sin marcadores de cita (los números solo valen para el lote actual).
export const plainText = (parts) => parts.map((p) => p.text).join("\n---\n");
