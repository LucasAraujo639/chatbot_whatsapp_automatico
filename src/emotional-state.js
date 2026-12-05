// Máquina de estados emocionales por contacto (0–100): mantiene 6 indicadores numéricos persistidos
// en PostgreSQL (vía doc-store) y los traduce a instrucciones concretas para el system prompt en cada turno.
import { normalize } from "./topics.js";

export const EMOTION_KEYS = ["openness", "anger", "humor", "affection", "interest", "energy"];

export const DEFAULT_EMOTION_STATE = Object.freeze({
  openness: 15,  // Apertura / Confianza (inverso a Timidez)
  anger: 10,     // Enojo / Fastidio
  humor: 20,     // Humor / Complicidad
  affection: 0,  // Afecto / Romántico
  interest: 20,  // Interés / Curiosidad
  energy: 80,    // Energía / Batería social
});

const HOUR_MS = 60 * 60 * 1000;
const clamp = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : fallback;
};

// Normaliza cualquier objeto guardado (o vacío) a los 6 indicadores válidos en 0–100.
export function normalizeEmotionState(raw = null) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    openness: clamp(src.openness, DEFAULT_EMOTION_STATE.openness),
    anger: clamp(src.anger, DEFAULT_EMOTION_STATE.anger),
    humor: clamp(src.humor, DEFAULT_EMOTION_STATE.humor),
    affection: clamp(src.affection, DEFAULT_EMOTION_STATE.affection),
    interest: clamp(src.interest, DEFAULT_EMOTION_STATE.interest),
    energy: clamp(src.energy, DEFAULT_EMOTION_STATE.energy),
    updatedAt: Number.isFinite(src.updatedAt) ? src.updatedAt : 0,
    turnCount: Number.isFinite(src.turnCount) ? Math.max(0, Math.round(src.turnCount)) : 0,
  };
}

// Recuperación natural con el paso de las horas: la energía vuelve a subir y el enojo se enfría,
// mientras que la confianza, el humor y el afecto construidos se conservan.
export function applyTimeDecay(raw, nowMs = Date.now()) {
  const s = normalizeEmotionState(raw);
  if (!s.updatedAt || nowMs <= s.updatedAt) return s;
  const hours = (nowMs - s.updatedAt) / HOUR_MS;
  if (hours < 0.5) return s;
  const moveToward = (val, target, ratePerHour) => {
    const step = Math.round(hours * ratePerHour);
    if (val < target) return Math.min(target, val + step);
    if (val > target) return Math.max(target, val - step);
    return val;
  };
  return {
    ...s,
    energy: moveToward(s.energy, DEFAULT_EMOTION_STATE.energy, 12),
    anger: moveToward(s.anger, DEFAULT_EMOTION_STATE.anger, 10),
  };
}

const INSULT_RE = /\b(?:bobo|pelotud[oa]|idiota|forr[oa]|bolud[oa]|tarad[oa]|estupid[oa]|inutil|tont[oa]|imbecil|gil|mierda|callate|cerra el orto|andate a|sos un bot|bot de mierda|dejate de joder)\b/;
const BORING_RE = /^(?:hola+|buenas+|che+|todo bien\??|como estas\??|que haces\??|nada|vos\??|y vos\??|que onda\??|todo tranqui\??)$/;
const HUMOR_RE = /(?:jaja|jeje|jiji|haha|xd|ahre|posta|chiste|gracioso|me muero|jsjs|😂|🤣|😜|😏)/;
const AFFECTION_RE = /\b(?:amor|bebe|bb|lind[oa]|hermos[oa]|precios[oa]|te quiero|te amo|te extrano|me gustas|bomb[oó]n|mi vida|cielo|corazon)\b|[❤️🥰😘😍💕🔥]/u;
const POLITE_WARM_RE = /\b(?:gracias|porfa|por favor|perd[oó]n|disculpa|genial|que bueno|me alegro|cuidate)\b/;

// Actualiza los 6 indicadores según el bloque de mensajes entrantes del contacto.
export function updateEmotionState(prevRaw, incomingText, { nowMs = Date.now(), msgCount = 1 } = {}) {
  const s = applyTimeDecay(prevRaw, nowMs);
  const raw = String(incomingText ?? "").trim();
  const norm = normalize(raw);
  const count = Math.max(1, Number(msgCount) || 1);

  let { openness, anger, humor, affection, interest, energy } = s;

  // 1. Energía / batería social: baja con cada turno y más rápido si mandan ráfagas largas de spam.
  energy -= count >= 4 ? 6 + Math.min(10, count) : 2;

  const isInsult = INSULT_RE.test(norm);
  const isBoring = BORING_RE.test(norm);
  const isFunny = HUMOR_RE.test(norm) || HUMOR_RE.test(raw);
  const isAffectionate = AFFECTION_RE.test(norm) || AFFECTION_RE.test(raw);
  const isWarm = POLITE_WARM_RE.test(norm);
  const isSubstantive = raw.length >= 45 || (raw.includes("?") && !isBoring && raw.length >= 20);

  // 2. Enojo / fastidio
  if (isInsult) {
    anger += 26;
    openness -= 12;
    humor -= 12;
    affection -= 15;
    interest -= 10;
  } else if (count >= 5) {
    anger += 12;
  } else if (isBoring && interest <= 25) {
    anger += 5;
  } else if (isWarm || isFunny || isSubstantive) {
    anger -= 6;
  }

  // 3. Interés / curiosidad
  if (isBoring) {
    interest -= 8;
  } else if (isSubstantive && !isInsult) {
    interest += 12;
  } else if (!isInsult && raw.length >= 18) {
    interest += 4;
  }

  // 4. Humor / complicidad
  if (isFunny && !isInsult && anger < 50) {
    humor += 10;
  }

  // 5. Apertura / confianza (crece de a poco con charla genuina y respetuosa)
  if (!isInsult && anger < 40) {
    if (isSubstantive) openness += 6;
    else if (!isBoring && raw.length >= 12) openness += 3;
  }

  // 6. Afecto / romántico: solo sube si ya hay cierta apertura; si tiran onda muy pronto, frena en seco.
  if (isAffectionate && !isInsult) {
    if (openness >= 40 && anger < 35) {
      affection += 10;
    } else if (openness < 25) {
      anger += 6; // coqueteo prematuro con poca confianza genera rechazo/freno
    }
  }

  return {
    openness: clamp(openness, s.openness),
    anger: clamp(anger, s.anger),
    humor: clamp(humor, s.humor),
    affection: clamp(affection, s.affection),
    interest: clamp(interest, s.interest),
    energy: clamp(energy, s.energy),
    updatedAt: nowMs,
    turnCount: s.turnCount + 1,
  };
}

// Traduce los 6 indicadores numéricos a directivas claras de comportamiento para el system prompt.
export function formatEmotionBlock(rawState) {
  if (!rawState) return "";
  const s = normalizeEmotionState(rawState);
  const cues = [];

  if (s.openness <= 25) cues.push("Apertura baja: sos reservado/distante y desconfiado; respondé bien corto o con monosílabos y no cuentes nada personal tuyo todavía.");
  else if (s.openness >= 70) cues.push("Apertura alta: hay mucha confianza; hablá fluido, contá cosas tuyas con naturalidad y podés tomar iniciativa.");

  if (s.anger >= 85) cues.push("Enojo al límite: estás harto y caliente con esta persona; si te insultó devolvesela fuerte al mismo nivel, tirá un cierre bien cortante y agregá exactamente [IGNORE_USER] al final para cortar la conversación.");
  else if (s.anger >= 50) cues.push("Enojo/fastidio alto: respondé seco, cortante y con pocas ganas; si te falta el respeto o te insulta, no te achiques y devolvesela con la misma moneda (con bronca real o puteada coloquial acorde a tu tono).");
  else if (s.anger <= 30) cues.push("Enojo bajo: estás tranquilo y tolerante.");

  if (s.humor >= 65) cues.push("Humor/complicidad alto: seguí el juego, tirá chicanas amistosas o chistes cortos acordes a tu estilo.");
  else if (s.humor <= 30) cues.push("Humor bajo: tono más bien serio y literal, sin forzar chistes.");

  if (s.affection <= 20) cues.push("Afecto/romántico bajo: cero filtro romántico; si te tiran onda o coquetean, frenalo en seco o hacete el desentendido.");
  else if (s.affection >= 60) cues.push("Afecto alto: tono más tierno, atento y cálido; podés aceptar o devolver el coqueteo.");

  if (s.interest <= 25) cues.push("Interés bajo: el tema está aburrido o genérico; respondé cortante sin remar la charla ni hacer preguntas de compromiso.");
  else if (s.interest >= 65) cues.push("Interés alto: estás enganchado con lo que cuenta; podés preguntar un poco más sobre el mismo tema.");

  if (s.energy <= 20) cues.push("Energía/batería social muy baja: respondé súper corto y tirá alguna indirecta de que estás cansado, ocupado o por desconectarte.");

  return `\nEstado emocional actual con esta persona (0–100; guiá tu tono y actitud según estos valores sin mencionarlos nunca):\n- Apertura/Confianza: ${s.openness}/100 · Enojo/Fastidio: ${s.anger}/100 · Humor/Complicidad: ${s.humor}/100 · Afecto/Romántico: ${s.affection}/100 · Interés/Curiosidad: ${s.interest}/100 · Energía: ${s.energy}/100\n${cues.map((c) => `- ${c}`).join("\n")}\n`;
}
