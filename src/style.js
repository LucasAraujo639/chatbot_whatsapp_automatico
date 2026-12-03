import { buildLexicon } from "./lexicon.js";

const LINE = /^‎?\[?(\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4}),? (\d{1,2}:\d{2})(?::\d{2})?(?:\s?[ap]\.?\s?m\.?)?\]?\s*-?\s*([^:]+?): (.*)$/i;
const SKIP = /omitted|omitido|<Multimedia|mensaje eliminado|eliminaste este mensaje|image omitted|imagen omitida|you deleted this message|this message was deleted|se elimin[oó] este mensaje|^null$/i;

const EDITED = /\s*<(?:This message was edited|Se edit[oó] este mensaje\.?)>/gi;

export function parseText(raw) {
  const msgs = [];
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(LINE);
    if (m) msgs.push({ who: m[3].trim(), text: m[4].trim() });
    else if (msgs.length && line.trim()) msgs[msgs.length - 1].text += "\n" + line.trim();
  }
  return msgs.map((m) => ({ ...m, text: m.text.replace(/[\u200e\u200f]/g, "").replace(EDITED, "").trim() })).filter((m) => m.text && !SKIP.test(m.text));
}

// Export de Instagram ("Descargar tu información" → mensajes, formato JSON: message_1.json).
// Viene del más nuevo al más viejo y con el UTF-8 mal decodificado (cada byte como un carácter latin1).
const IG_SKIP = /^(liked a message|le gustó un mensaje|reacted .+ to your message|reaccionó .+ a tu mensaje|.+ sent an attachment\.?|.+ envió un archivo adjunto\.?|you sent an attachment\.?|enviaste un archivo adjunto\.?)$/i;
const fixMojibake = (s) => {
  const t = String(s ?? "");
  if (![...t].every((ch) => ch.charCodeAt(0) < 256)) return t; // ya está bien decodificado
  const fixed = Buffer.from(t, "latin1").toString("utf8");
  return fixed.includes("\uFFFD") ? t : fixed;
};

/** Mensajes de un export de Instagram (objeto o texto JSON), en orden cronológico, con el formato de `parseText`. */
export function parseInstagramExport(raw) {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  const list = Array.isArray(data?.messages) ? data.messages : [];
  return list
    .filter((m) => typeof m?.content === "string" && !m.is_unsent && !m.share && !m.photos && !m.videos && !m.audio_files)
    .sort((a, b) => (a.timestamp_ms ?? 0) - (b.timestamp_ms ?? 0))
    .map((m) => ({ who: fixMojibake(m.sender_name).trim(), text: fixMojibake(m.content).trim() }))
    .filter((m) => m.who && m.text && !IG_SKIP.test(m.text));
}

/** Texto pegado/subido en Entrenamiento: export de Instagram (JSON) o de WhatsApp (.txt). */
export function parseChatExport(raw) {
  const t = String(raw ?? "").trim();
  if (t.startsWith("{")) {
    try { return parseInstagramExport(t); } catch {}
  }
  return parseText(t);
}

export function participants(msgs) {
  const c = {};
  for (const m of msgs) c[m.who] = (c[m.who] || 0) + 1;
  return Object.entries(c).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

export function buildExamples(msgs, me, max = 40) {
  const pairs = [];
  for (let i = 1; i < msgs.length; i++) {
    if (msgs[i].who === me && msgs[i - 1].who !== me) pairs.push({ them: msgs[i - 1].text, me: msgs[i].text });
  }
  const step = Math.max(1, Math.floor(pairs.length / max));
  return pairs.filter((_, i) => i % step === 0).slice(-max);
}

export function statsOf(msgs, me) {
  const mine = msgs.filter((m) => m.who === me).map((m) => m.text);
  const avgLen = Math.round(mine.reduce((a, t) => a + t.length, 0) / (mine.length || 1));
  const emoji = {};
  for (const t of mine) for (const e of t.match(/\p{Extended_Pictographic}/gu) ?? []) emoji[e] = (emoji[e] ?? 0) + 1;
  const topEmoji = Object.entries(emoji).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([e]) => e).join(" ");
  const lowercasePct = Math.round((mine.filter((t) => t === t.toLowerCase()).length / (mine.length || 1)) * 100);
  return { count: mine.length, avgLen, topEmoji, lowercasePct };
}

// Agrupa mensajes seguidos del mismo autor en "tandas" y arma pares (últimos mensajes del contacto → toda tu tanda).
export function buildCorpus(msgs, me, { theirContext = 3, maxMine = 5 } = {}) {
  const turns = [];
  for (const m of msgs) {
    const last = turns.at(-1);
    if (last?.mine === (m.who === me)) last.texts.push(m.text);
    else turns.push({ mine: m.who === me, texts: [m.text] });
  }
  const pairs = [];
  for (let i = 1; i < turns.length; i++) {
    if (turns[i].mine && !turns[i - 1].mine) pairs.push({ them: turns[i - 1].texts.slice(-theirContext), me: turns[i].texts.slice(0, maxMine) });
  }
  return pairs;
}

// Arma el perfil de estilo a partir de un chat exportado. Solo cálculo: lo guarda src/adapters/style-files.js.
export function buildProfile(msgs, me, lastN = 10000) {
  // Solo los mensajes más recientes: el estilo viejo ya no es cómo habla hoy
  const recent = msgs.slice(-Math.max(1, Number(lastN) || 10000));
  const corpus = buildCorpus(recent, me);
  const lexicon = buildLexicon(recent.filter((m) => m.who === me).map((m) => m.text));
  const profile = { me, usedMessages: recent.length, stats: statsOf(recent, me), examples: buildExamples(recent, me), pairs: corpus.length, vocabulary: lexicon.size };
  return { profile, corpus, lexicon };
}
