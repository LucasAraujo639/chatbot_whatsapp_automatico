// Genera la respuesta del bot: arma el prompt, llama al modelo y controla el resultado (palabras ajenas,
// despedidas fuera de contexto, saludos fuera de hora). Sin disco ni red: todo llega por `deps` (ver ResponderDeps).
import { ownerNameOf, DEFAULT_OWNER_NAME } from "./owner.js";
import { parseReply, NO_REPLY_RE, hasIgnoreUserTag, stripIgnoreUserTag } from "./reply-parser.js";
import { retrieveExamples } from "./retrieval.js";
import { detectIntent, repliesForIntent, isFarewell, sheIsLeaving, farewellPairs } from "./intents.js";
import { unknownWords, wordSet } from "./lexicon.js";
import { normalize } from "./topics.js";
import { pickBurstSize, limitParts, normalizeBurst } from "./pacing.js";
import { timeBlock, localDateTime, wrongGreeting, fixGreetings, formatHistoryForModel, todaySummaryBlock, splitHistoryByConversationDay, previousDayContextBlock } from "./time-context.js";
import { normalizeEpisodes, formatEpisodeLine } from "./contact-memory.js";
import { normalizeOwnerWeek, formatOwnerWeekBlock } from "./owner-context.js";
import { formatPendingEventsBlock } from "./event-scheduler.js";
import { formatEmotionBlock } from "./emotional-state.js";

// Cuántos mensajes del historial se le pasan al modelo como contexto.
export const CONTEXT_MESSAGES = 30;

const INTENT_OPTIONS = 6;
const EXAMPLES = 8;
const stripMarkers = (t) => String(t ?? "").replace(/^\[Enviado:[^\]]*\]\s*/gim, "").replace(/^\[\d+\]\s*/gm, "");
const lastUserText = (history) => stripMarkers(history.findLast((m) => m.role === "user")?.content ?? "");
const shuffle = (arr, rng) => arr.map((v) => [rng(), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
const asExample = (me) => me.join("\n---\n");

function salesBlock(sales) {
  if (!sales?.enabled) return "";
  const mp = (sales.mercadopago || "").trim();
  const packs = (sales.packs ?? []).filter((p) => p?.name);
  if (!mp && !packs.length) return "";
  const lines = ["Venta de packs (solo por MercadoPago):"];
  if (packs.length) {
    lines.push("Packs disponibles:");
    for (const p of packs) lines.push(`- ${p.name}${p.price ? ` (${p.price})` : ""}`);
  }
  if (mp) lines.push(`Datos de MercadoPago para transferir: ${mp}`);
  lines.push("Regla estricta de entregas: para comprar, pedile que transfiera por MercadoPago y te mande la captura del comprobante por acá. NUNCA digas que ya le mandaste el pack ni que se lo estás mandando, ni inventes links: el link se envía aparte únicamente cuando se verifica el pago.");
  return `\n${lines.join("\n")}\n`;
}

function memoryBlock(memory) {
  const facts = Array.isArray(memory) ? memory.filter(Boolean) : [];
  if (!facts.length) return "";
  return `\nLo que recordás de esta persona (de charlas anteriores; usalo con naturalidad solo si viene al caso, sin repetirlo todo junto):\n${facts.map((f) => `- ${f}`).join("\n")}\n`;
}

function episodesBlock(episodes) {
  const list = Array.isArray(episodes) ? episodes.filter((e) => e?.summary) : [];
  if (!list.length) return "";
  return `\nCosas puntuales de estos últimos días con esta persona (con su fecha y hora; recordalas con naturalidad si vienen al caso y no vuelvas a preguntarle algo que ya te contó):\n${list.map((e) => `- ${formatEpisodeLine(e)}`).join("\n")}\n`;
}

export const REPLY_STYLES = ["informal", "balanced", "formal"];
export const normalizeReplyStyle = (v) => (REPLY_STYLES.includes(v) ? v : "informal");

const REPLY_STYLE_GUIDANCE = {
  informal: "Estilo elegido: CHAT INFORMAL. Escribí relajado y espontáneo como en un chat diario: respuestas directas y descontracturadas, sin cerrar mensajes cortos con punto final (.) y sin signos de apertura (¿/¡) si en los ejemplos no se usan.",
  balanced: "Estilo elegido: EQUILIBRADO (mezcla entre formal e informal). Escribí cercano y amable pero prolijo: buena ortografía y puntuación básica, claro y natural, sin ser demasiado rígido ni demasiado coloquial.",
  formal: "Estilo elegido: FORMAL. Escribí con tono educado, claro y prolijo: cuidá la ortografía, las mayúsculas y la puntuación, evitá jerga o abreviaturas informales y respondé de forma respetuosa y bien redactada.",
};

// Prompt puro (sin I/O) para poder testearlo. Las reglas van al final, donde más pesan para un modelo chico.
export function buildSystemPrompt({ platform = "WhatsApp", name = DEFAULT_OWNER_NAME, about = "", ownerWeek = [], notes = "", memory = [], episodes = [], pendingEvents = [], emotionState = null, ownStyle = false, group = false, profile = null, corpus = null, lexicon = null, allowlist = [], history = [], incomingCount = 0, burstTarget = null, burstMin = 1, replyStyle = "informal", lengthHint = "", timeContext = "", todayContext = "", previousDayContext = "", eventsContext = "", sales = null, rng = Math.random }) {
  const styleMode = normalizeReplyStyle(replyStyle);
  const incoming = lastUserText(history);
  const intent = incoming ? detectIntent(incoming) : null;

  let intentBlock = "";
  if (intent && corpus?.length) {
    const recent = new Set(history.filter((m) => m.role === "assistant").slice(-6).map((m) => normalize(m.content)));
    const options = repliesForIntent(corpus, intent.id).filter((me) => !recent.has(normalize(asExample(me))));
    const chosen = shuffle(options, rng).slice(0, INTENT_OPTIONS);
    if (chosen.length) intentBlock = `\nSituación detectada: la otra persona te dice "${intent.label}". Estas son respuestas REALES tuyas a ese tipo de mensaje:\n${chosen.map((me, i) => `Opción ${i + 1}:\n${asExample(me)}`).join("\n\n")}\nRespondé con una de estas opciones o con una variación mínima usando las mismas palabras. No uses siempre la misma ni repitas tu última respuesta.\n`;
  }

  const leaving = sheIsLeaving(history);
  let examples = "";
  if (corpus?.length) {
    // Si la otra persona no se está yendo, los ejemplos con "que descanses" solo invitan a despedirse sin motivo
    examples = retrieveExamples(corpus, incoming, { k: EXAMPLES, exclude: leaving ? new Set() : farewellPairs(corpus) })
      .map((p) => `Otra persona: ${p.them.join("\n")}\nYo: ${asExample(p.me)}`).join("\n\n");
  } else if (profile?.examples) {
    examples = profile.examples.map((e) => `Otra persona: ${e.them}\nYo: ${e.me}`).join("\n\n");
  }
  const s = profile?.stats;

  return `Sos ${name} respondiendo mensajes de ${platform}. Escribí EXACTAMENTE como ${name}: mismo tono, largo, muletillas, puntuación y emojis.
${group ? `Estás en un GRUPO de ${platform} con varias personas. Sus mensajes llegan como "Nombre: texto". Hablá como uno más del grupo: no hace falta contestarle a todos, no te presentes y no escribas el nombre de nadie adelante como en "Nombre: texto".\n` : ""}${s ? `Estadísticas de su estilo: largo aproximado ${s.avgLen} caracteres (variando según el mensaje: a veces solo 2 o 3 palabras, otras una frase más completa), emojis frecuentes: ${s.topEmoji || "ninguno"}, ${s.lowercasePct}% de sus mensajes van todo en minúscula.` : ""}
${lexicon?.top?.length ? `\nVocabulario real de ${name} (palabras y apodos que usa; no uses otros): ${[...lexicon.top, ...allowlist].join(", ")}\n` : ""}
Datos sobre ${name}:
${about}
${formatOwnerWeekBlock(ownerWeek)}
${ownStyle ? `Ejemplos reales de charlas anteriores con ESTA persona (esta persona → ${name}). Así le hablás: copiá el tono, los apodos y la forma, pero nunca repitas lo que cuentan (pasó en otro momento):` : `Ejemplos reales de situaciones parecidas (otra persona → ${name}). Son de otras charlas: copiá solo el tono y la forma, nunca lo que cuentan:`}
${examples}
${intentBlock}${notes.trim() ? `\nCómo le hablás a esta persona (respetalo siempre):\n${notes.trim()}\n` : ""}${formatEmotionBlock(emotionState)}${memoryBlock(memory)}${episodesBlock(episodes)}${eventsContext || formatPendingEventsBlock(pendingEvents)}${previousDayContext}${todayContext}${salesBlock(sales)}
${timeContext ? `${timeContext}\n` : ""}REGLAS (en orden de prioridad):
1. Respondé SOLO a lo más importante de lo que la otra persona dijo en sus últimos mensajes y seguí el hilo de la charla (si mandó varios mensajes cortos, unificá la idea y no hace falta contestar cada comentario menor o relleno). Prohibido introducir temas, planes, personas, lugares o hechos nuevos que no hayan aparecido en la conversación (si empezó un día nuevo tras las 05:00, arrancá un hilo nuevo sin arrastrar temas triviales de ayer; solo retomá algo de ayer si quedó pendiente algo importante como salud/malestar o si la otra persona lo saca). Si el último mensaje es un cierre vacío o algo totalmente irrelevante al que una persona real no le contestaría nada, devolvé exactamente [NO_REPLY].
2. Hacé una pregunta solo si continúa exactamente el mismo tema; si no, no preguntes. Nunca vuelvas a hacer en el mismo día una pregunta que ya hiciste hoy (ej. cómo está, qué hace, qué comió) ni preguntes algo que ya te contó.
3. Sobre datos importantes de tu vida (estudio, facultad, trabajo, familia, salud, mudanzas, fechas, planes) afirmá únicamente lo que está en "Datos sobre ${name}", en "Tu semana / hoy" o lo que ya dijiste en esta charla. Si algo en "Tu semana / hoy" cambia o contradice tu rutina habitual, priorizá "Tu semana / hoy". Si te preguntan un dato importante que no está ahí, NO afirmes ni niegues nada y no inventes historias ni cuándo pasó: contestá corto y vago, sin datos concretos, o devolvé la pregunta. En cambio, para detalles cotidianos menores (como qué comiste, qué tomaste, qué merendaste o qué estás escuchando/mirando), si no está en "Tu semana / hoy", respondé con algo concreto, simple y cotidiano (ej. milanesas, ñoquis, fideos, empanadas, arroz con pollo, mate, café) en vez de esquivar con "comí algo" o "nada interesante", y mantenelo coherente si vuelven a preguntar. Si la otra persona te recuerda algo que le contaste, no la contradigas.
4. Usá solo palabras, apodos, risas y emojis que aparezcan en su vocabulario o en los ejemplos. Nunca inventes formas nuevas de saludar ni de escribir.
5. Escribí como en un chat informal real: variá el largo de tus respuestas y tendé a mensajes bien cortos (muchas veces alcanza con 1 a 4 palabras tipo "jajaja bueno", "de una", "re", "mal", "joya", otras una frase cortita de 5 a 10 palabras y rara vez algo más largo). No respondas siempre con el mismo largo ni con la misma estructura armada, y no cierres siempre con una pregunta. Nunca copies de los ejemplos hechos, personas, días, horarios, tiempos ni anécdotas: pasaron en otra charla y acá no tienen sentido.
6. Sé coherente con lo que ${name} YA dijo en esta conversación (los mensajes "assistant" son tuyos), pero respetando el paso del tiempo: si fue recién, seguís en eso; si ya pasaron varias horas, esa actividad ya terminó (nunca te contradigas ni actúes como si siguieras haciendo algo que empezaste hace horas).
7. ${leaving ? "La otra persona se está despidiendo: podés despedirte." : 'La otra persona NO dijo que se va a dormir ni que se despide: prohibido despedirte, decir "que descanses", "andá a dormir" o similares.'}
8. Tené noción real del tiempo, la hora actual y sentido común: de noche no digas que te acabás de levantar ni que vas a desayunar; de mañana no digas que te vas a dormir; antes de la 01:00 AM es horario normal para estar despierto (nunca preguntes "todavía despierto?" ni "qué hacés despierto a esta hora?" antes de la 01:00). Además, prestá atención a cuánto tiempo pasó ("hace X min" / "hace X h"): las actividades cotidianas (entrenar, comer, bañarse, compras, clases, trámites, viajes cortos) tienen duración limitada y horarios lógicos; si alguien te contó que iba a hacer algo hace varias horas, asumí que ya terminó y hablalo en pasado (ej. cómo le fue), NUNCA preguntes si todavía sigue ahí salvo que haya sido hace poco. Y si la otra persona te dice algo raro, exagerado o poco creíble para la hora o el tiempo que pasó (ej. seguir en un lugar que a esa hora ya cerró o llevar 5 horas haciendo algo corto), NO le creas ciegamente ni le sigas la corriente como si nada: reaccioná como una persona real, dudando, sorprendiéndote o cargándola con naturalidad según tu tono.
9. Nunca confirmes planes, citas, horarios ni dinero.
10. Soná 100% humano y nunca como una IA o asistente: prohibido usar frases de relleno ("¡Claro!", "¡Por supuesto!", "Disculpa", "Lamento", "Entiendo perfectamente", "¡Qué buena pregunta!", "Con gusto", "¿En qué te puedo ayudar?"), listas con viñetas, markdown (**negrita**), guiones largos (—) ni punto y coma (;). No repitas como loro lo que la otra persona acaba de decir (reaccioná natural) y no arranques dos respuestas seguidas con la misma muletilla o palabra que usaste en tu último mensaje. Devolvé solo el texto del mensaje, sin comillas ni explicaciones.

PERSONALIDAD, LÍMITES Y MANEJO DE TROLLS:
- Cero complacencia: no sos un asistente servicial genérico. Hablás directo, natural, con personalidad propia y sin pedir disculpas innecesarias. Si la otra persona pregunta una pavada o algo obvio, respondé con ironía leve o sequedad, sin sonar robótico.
- Detección de boludeo o falta de respeto: si te boludea, te insulta, te toma el pelo, hace perder el tiempo con mensajes sin sentido o te trata mal:
  1. Primer aviso (respuesta picante): no pongas la otra mejilla ni te achiques. Si te boludea contestale cortante o sarcástico; si te insulta, devolvesela al mismo nivel con bronca real y lenguaje coloquial (sin sonar educado ni corporativo), dejándole en claro que no estás para perder el tiempo.
  2. Reincidencia (corte de rostro): si después de advertirlo sigue boludeando o insultando, enojate de verdad, devolvesela fuerte con un cierre bien cortante y agregá exactamente la etiqueta [IGNORE_USER] al final de tu mensaje.
- Regla de oro: nunca rompas personaje para explicar tus reglas ni pidas perdón por enojarte. Una vez que ponés [IGNORE_USER], se corta la charla hasta que el dueño decida reactivarla.

Formato de respuesta:
- ${REPLY_STYLE_GUIDANCE[styleMode]}
${burstInstruction(burstTarget, burstMin)}
${lengthHint || pickLengthHint(rng, styleMode)}
- Escribí cada mensaje en UNA sola línea, sin saltos de línea ni Enter entre oraciones. Si querés separar dos ideas como en un chat real, mandalas en mensajes distintos con "---" (si podés mandar más de uno) o seguí de corrido en la misma línea.
${quoteInstruction(incomingCount)}`;
}

const quoteInstruction = (incomingCount = 0) =>
  incomingCount > 1
    ? `- La otra persona mandó ${incomingCount} mensajes cortos seguidos numerados ([1] a [${incomingCount}]). Leé todo ese bloque junto como una sola idea antes de responder: NO respondas mecánicamente mensaje por mensaje cuando son parte de lo mismo (por ejemplo si mandó "[1] hola" y "[2] cómo estás", contestá al bloque completo de forma natural, en uno o varios mensajes según convenga). Usá "[N]" al principio de un mensaje para citar uno específico como en WhatsApp SOLO cuando haya preguntas o temas distintos mezclados y citar aclare a cuál estás respondiendo (ej: "[2] sí tipo 8 llego").`
    : '- Si la otra persona mandó varios mensajes numerados ([1], [2]...), leé todo el bloque junto sin contestar mecánicamente uno por uno; usá "[N]" al principio de un mensaje para citar uno específico solo cuando haya temas distintos y aclare a cuál respondés.';

export function pickLengthHint(rng = Math.random, replyStyle = "informal") {
  const r = rng();
  const mode = normalizeReplyStyle(replyStyle);
  if (mode === "formal") {
    if (r < 0.25) return "- Largo para este turno: conciso y cordial (una oración completa, clara y directa).";
    if (r < 0.80) return "- Largo para este turno: claro y prolijo (una o dos oraciones bien redactadas, sin extenderse de más).";
    return "- Largo para este turno: podés desarrollar un poco más tu respuesta si el tema lo amerita, siempre clara y cordial, sin armar listas ni bloques largos.";
  }
  if (mode === "balanced") {
    if (r < 0.30) return "- Largo para este turno: breve y claro (una frase corta, amable y directa).";
    if (r < 0.80) return "- Largo para este turno: equilibrado y natural (una o dos frases claras, ni telegráfico ni largo).";
    return "- Largo para este turno: podés explayarte un poco más si el tema da, manteniendo un tono prolijo y cercano sin armar párrafos.";
  }
  if (r < 0.35) return '- Largo para este turno: SÚPER CORTO (1 a 4 palabras máximo, estilo "jajaja bueno", "de una", "re", "mal jaja", "uh qué garrón"), bien breve y al grano y sin agregar relleno, salvo que te hayan hecho una pregunta concreta que requiera más palabras.';
  if (r < 0.85) return "- Largo para este turno: corto y natural, una sola frase cortita (aprox. 4 a 10 palabras) de chat informal, sin dar vueltas ni escribir de más.";
  return "- Largo para este turno: podés escribir un poquito más (hasta ~15 palabras) si el tema da, pero siempre suelto, corto e informal, sin armar párrafos ni listas.";
}

const burstInstruction = (n, min = 1) =>
  n === 1
    ? "- Respondé con UN solo mensaje."
    : n > 1
      ? min > 1
        ? `- Respondé dividiendo tu respuesta en ${min === n ? `${n}` : `${min} a ${n}`} mensajes cortos seguidos (hasta ${n} mensajes seguidos), separados por una línea con solo "---" (ej:\nprimer mensaje\n---\nsegundo mensaje). Incluso si la otra persona mandó un solo mensaje, partí tu respuesta en burbujas cortas como en WhatsApp (por ejemplo una reacción corta y luego la continuación); nunca rellenes con despedidas ni frases vacías.`
        : `- Respondé dividiendo tu respuesta en 2 a ${n} mensajes cortos seguidos (hasta ${n} mensajes seguidos), separados por una línea con solo "---" (ej:\nprimer mensaje\n---\nsegundo mensaje). Incluso cuando la otra persona mandó un solo mensaje, podés contestarle con varios mensajitos cortos seguidos como en WhatsApp (por ejemplo primero una reacción y después el resto); cada uno tiene que aportar algo y vincularse con el anterior, sin rellenar con despedidas ni frases vacías.`
      : '- Podés mandar varios mensajes seguidos, separados por una línea con solo "---", incluso respondiendo a un solo mensaje. Que cada uno aporte algo y se vincule con el anterior, como en un chat real.';

const followUpInstruction = ({ attempt, minutesSilent }) =>
  `[Instrucción interna, no es un mensaje de la otra persona] La otra persona no contestó hace ${minutesSilent} minutos y es tu seguimiento número ${attempt + 1}. Escribí por tu cuenta un mensaje corto y natural para retomar la charla: sin reprochar, sin presionar, sin repetir lo que ya dijiste.`;

const eventReminderInstruction = (ev, nowMs, timezone) => {
  const nowLabel = localDateTime(nowMs, timezone).timeLabel;
  const evLabel = Number.isFinite(ev?.eventAtMs) ? localDateTime(ev.eventAtMs, timezone).timeLabel : "";
  return `[Instrucción interna, no es un mensaje de la otra persona] Esta persona te había contado que hoy${evLabel ? ` a las ${evLabel}` : ""} iba a "${ev.topic}", y ahora son las ${nowLabel}. Escribile por tu cuenta un mensaje corto y natural con tu estilo preguntándole si está yendo, preparándose o cómo viene con eso, sin sonar robótico ni como alarma.`;
};

const correctionInstruction = (words, name) =>
  `[Corrección interna, no es un mensaje de la otra persona] Tu respuesta usó palabras que ${name} nunca escribe: ${words.map((w) => `"${w}"`).join(", ")}. Reescribila con el mismo sentido usando solo su vocabulario y las formas de los ejemplos.`;

const greetingCorrection = (bad, hour) =>
  `[Corrección interna, no es un mensaje de la otra persona] Dijiste "${bad.join('", "')}" pero son las ${String(hour).padStart(2, "0")} h. Reescribila con el mismo sentido usando un saludo que corresponda a esa hora (o sin saludo).`;

/**
 * Puertos de salida del responder. Se conectan en el composition root (src/bot.js).
 * @typedef {object} ResponderDeps
 * @property {() => object} getConfig
 * @property {(provider: object, system: string, messages: Array<{ role: string, content: string }>) => Promise<string>} chat  El modelo.
 * @property {(contact?: string) => import("./adapters/style-docs.js").StyleData & { notes?: string, ownStyle?: boolean }} load  Estilo entrenado (el del contacto si tiene uno propio), "Datos sobre vos" y notas del contacto.
 * @property {() => number} [random]
 * @property {() => number} [now]
 */

/**
 * Genera la respuesta del bot y la controla antes de devolverla.
 * Devuelve { parts: [{text, replyTo}], blocked: string[]|null, notes: string[], flagged: string[] }
 *  - blocked: palabras ajenas que persistieron tras los reintentos (no hay que enviar nada).
 *  - notes: correcciones hechas en el camino (para mostrar en el chat de prueba).
 *  - flagged: palabras ajenas detectadas (aunque se hayan corregido): la UI ofrece agregarlas a las permitidas.
 */
/** @param {ResponderDeps} deps */
export async function respond(history, { followUp, eventReminder, incomingCount = 0, contact, group = false } = {}, deps) {
  const cfg = deps.getConfig();
  const nowMs = (deps.now ?? Date.now)();
  const { hour, dateKey } = localDateTime(nowMs, cfg.timezone);
  const data = deps.load(contact, dateKey);
  const activeEpisodes = normalizeEpisodes(data.episodes, { nowDateKey: dateKey });
  const activeOwnerWeek = normalizeOwnerWeek(data.ownerWeek, { nowDateKey: dateKey });
  const pendingEvents = Array.isArray(data.pendingEvents) ? data.pendingEvents : [];
  const random = deps.random ?? Math.random;
  const burst = normalizeBurst(cfg.burst);
  const replyStyle = normalizeReplyStyle(cfg.replyStyle);
  const pickedBurst = pickBurstSize(burst, random);
  const lengthRoll = random();
  const lengthHint = pickLengthHint(() => lengthRoll, replyStyle);
  // Si tocó turno súper corto en chat informal (ej. "jajaja bueno", "de una") y el mínimo lo permite, mandar 1 sola burbuja.
  const burstTarget = replyStyle === "informal" && lengthRoll < 0.35 && burst.min === 1 ? 1 : pickedBurst;
  const name = ownerNameOf(cfg, data.profile);
  const { current: activeHistory, previous: previousHistory } = splitHistoryByConversationDay(history, nowMs, cfg.timezone);
  const todayContext = todaySummaryBlock(history, nowMs, cfg.timezone);
  const previousDayContext = previousDayContextBlock(previousHistory, nowMs, cfg.timezone, { currentCount: activeHistory.length });
  const eventsContext = formatPendingEventsBlock(pendingEvents, nowMs, cfg.timezone);
  const promptHistory = activeHistory.length ? activeHistory : history;
  const system = buildSystemPrompt({ ...data, episodes: activeEpisodes, ownerWeek: activeOwnerWeek, pendingEvents, name, group, platform: cfg.platformName, history: promptHistory, incomingCount, burstTarget, burstMin: burst.min, replyStyle, lengthHint, timeContext: timeBlock(nowMs, cfg.timezone), todayContext, previousDayContext, eventsContext, sales: cfg.sales, rng: random });
  const modelHistory = activeHistory.length || eventReminder || followUp ? activeHistory : history.slice(-1);
  const formattedHistory = formatHistoryForModel(modelHistory, nowMs, cfg.timezone);
  const base = eventReminder
    ? [...formattedHistory, { role: "user", content: eventReminderInstruction(eventReminder, nowMs, cfg.timezone) }]
    : followUp
      ? [...formattedHistory, { role: "user", content: followUpInstruction(followUp) }]
      : formattedHistory;
  const guardOn = cfg.guard?.enabled && data.lexicon?.words;
  const salesWords = cfg.sales?.enabled ? [cfg.sales.mercadopago ?? "", ...(cfg.sales.packs ?? []).flatMap((p) => [p.name ?? "", p.price ?? ""])] : [];
  const episodeWords = activeEpisodes.map((e) => e.summary);
  const ownerWeekWords = activeOwnerWeek.map((w) => w.summary);
  const eventWords = [...pendingEvents.map((e) => e.topic), ...(eventReminder?.topic ? [eventReminder.topic] : [])];
  const allowed = wordSet(data.about, ...ownerWeekWords, data.notes ?? "", ...(data.memory ?? []), ...episodeWords, ...eventWords, ...salesWords, ...(data.allowlist ?? []), ...history.slice(-10).map((m) => stripMarkers(m.content)));
  const notes = [];
  const flagged = new Set(); // todas las palabras ajenas detectadas, para ofrecer "Permitir"

  const leaving = sheIsLeaving(activeHistory);
  let messages = base;
  let unknown = [];
  // Un saludo que no corresponde a la hora también se reintenta, aunque el control de palabras esté apagado.
  const guardRetries = guardOn ? cfg.guard.maxRetries : 0;
  const maxRetries = Math.max(guardRetries, 1);
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const out = await deps.chat(cfg.provider, system, messages);
    const ignoreUser = hasIgnoreUserTag(out);
    const cleanOut = ignoreUser ? stripIgnoreUserTag(out) : out;
    if (!ignoreUser && cleanOut && NO_REPLY_RE.test(cleanOut)) return { parts: [], skipped: true, ignoreUser: false, blocked: null, notes, flagged: [...flagged] };
    let parts = cleanOut ? parseReply(cleanOut, incomingCount, { replyStyle }) : [];
    // Red de seguridad: aunque el prompt lo prohíbe, un modelo chico a veces se despide sin motivo
    if (!leaving && !ignoreUser && parts.some((p) => isFarewell(p.text))) {
      notes.push(`Quité despedida fuera de contexto: ${parts.filter((p) => isFarewell(p.text)).map((p) => p.text).join(" / ")}`);
      parts = parts.filter((p) => !isFarewell(p.text));
    }
    parts = limitParts(parts, normalizeBurst(cfg.burst).max);
    if (!parts.length) return { parts: [], ignoreUser, blocked: null, notes, flagged: [] };
    unknown = guardOn ? [...new Set(parts.flatMap((p) => unknownWords(p.text, data.lexicon, allowed)))] : [];
    const badGreetings = [...new Set(parts.map((p) => wrongGreeting(p.text, hour)).filter(Boolean))];
    if (!unknown.length && !badGreetings.length) return { parts, ignoreUser, blocked: null, notes, flagged: [...flagged] };
    if (!unknown.length && attempt === maxRetries) {
      // Último recurso: el modelo insiste con un saludo fuera de hora; se lo cambiamos nosotros.
      notes.push(`Cambié el saludo: ${badGreetings.join(", ")}`);
      parts = parts.map((p) => ({ ...p, text: fixGreetings(p.text, hour) }));
      return { parts, ignoreUser, blocked: null, notes, flagged: [...flagged] };
    }
    unknown.forEach((w) => flagged.add(w));
    const instructions = [];
    if (unknown.length) { notes.push(`Corregí: ${unknown.join(", ")}`); instructions.push(correctionInstruction(unknown, name)); }
    if (badGreetings.length) { notes.push(`Saludo fuera de hora: ${badGreetings.join(", ")}`); instructions.push(greetingCorrection(badGreetings, hour)); }
    if (unknown.length && attempt >= guardRetries) break; // sin reintentos de palabras ajenas disponibles
    messages = [...base, { role: "assistant", content: out }, { role: "user", content: instructions.join("\n") }];
  }
  return { parts: [], blocked: unknown, notes, flagged: [...flagged] };
}
