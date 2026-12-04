// Genera la respuesta del bot: arma el prompt, llama al modelo y controla el resultado (palabras ajenas,
// despedidas fuera de contexto, saludos fuera de hora). Sin disco ni red: todo llega por `deps` (ver ResponderDeps).
import { ownerNameOf, DEFAULT_OWNER_NAME } from "./owner.js";
import { parseReply } from "./reply-parser.js";
import { retrieveExamples } from "./retrieval.js";
import { detectIntent, repliesForIntent, isFarewell, sheIsLeaving, farewellPairs } from "./intents.js";
import { unknownWords, wordSet } from "./lexicon.js";
import { normalize } from "./topics.js";
import { pickBurstSize, limitParts, normalizeBurst } from "./pacing.js";
import { timeBlock, localDateTime, wrongGreeting, fixGreetings, formatHistoryForModel, todaySummaryBlock } from "./time-context.js";
import { normalizeEpisodes, formatEpisodeLine } from "./contact-memory.js";
import { normalizeOwnerWeek, formatOwnerWeekBlock } from "./owner-context.js";
import { formatPendingEventsBlock } from "./event-scheduler.js";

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

// Prompt puro (sin I/O) para poder testearlo. Las reglas van al final, donde más pesan para un modelo chico.
export function buildSystemPrompt({ platform = "WhatsApp", name = DEFAULT_OWNER_NAME, about = "", ownerWeek = [], notes = "", memory = [], episodes = [], pendingEvents = [], ownStyle = false, group = false, profile = null, corpus = null, lexicon = null, allowlist = [], history = [], burstTarget = null, timeContext = "", todayContext = "", eventsContext = "", sales = null, rng = Math.random }) {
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
${group ? `Estás en un GRUPO de ${platform} con varias personas. Sus mensajes llegan como "Nombre: texto". Hablá como uno más del grupo: no hace falta contestarle a todos, no te presentes y no escribas el nombre de nadie adelante como en "Nombre: texto".\n` : ""}${s ? `Estadísticas de su estilo: largo medio ${s.avgLen} caracteres, emojis frecuentes: ${s.topEmoji || "ninguno"}, ${s.lowercasePct}% de sus mensajes van todo en minúscula.` : ""}
${lexicon?.top?.length ? `\nVocabulario real de ${name} (palabras y apodos que usa; no uses otros): ${[...lexicon.top, ...allowlist].join(", ")}\n` : ""}
Datos sobre ${name}:
${about}
${formatOwnerWeekBlock(ownerWeek)}
${ownStyle ? `Ejemplos reales de charlas anteriores con ESTA persona (esta persona → ${name}). Así le hablás: copiá el tono, los apodos y la forma, pero nunca repitas lo que cuentan (pasó en otro momento):` : `Ejemplos reales de situaciones parecidas (otra persona → ${name}). Son de otras charlas: copiá solo el tono y la forma, nunca lo que cuentan:`}
${examples}
${intentBlock}${notes.trim() ? `\nCómo le hablás a esta persona (respetalo siempre):\n${notes.trim()}\n` : ""}${memoryBlock(memory)}${episodesBlock(episodes)}${eventsContext || formatPendingEventsBlock(pendingEvents)}${todayContext}${salesBlock(sales)}
${timeContext ? `${timeContext}\n` : ""}REGLAS (en orden de prioridad):
1. Respondé SOLO a lo que la otra persona dijo en sus últimos mensajes y seguí el hilo de la charla. Prohibido introducir temas, planes, personas, lugares o hechos nuevos que no hayan aparecido en la conversación.
2. Hacé una pregunta solo si continúa exactamente el mismo tema; si no, no preguntes. Nunca vuelvas a hacer en el mismo día una pregunta que ya hiciste hoy (ej. cómo está, qué hace, qué comió) ni preguntes algo que ya te contó.
3. Sobre tu vida (estudio, facultad, trabajo, familia, salud, mudanzas, fechas, qué hiciste o vas a hacer) afirmá únicamente lo que está en "Datos sobre ${name}", en "Tu semana / hoy" o lo que ya dijiste en esta charla. Si algo en "Tu semana / hoy" cambia o contradice tu rutina habitual, priorizá "Tu semana / hoy". Si te preguntan algo que no está ahí, NO afirmes ni niegues nada y no inventes historias ni cuándo pasó: contestá corto y vago, sin datos concretos, o devolvé la pregunta. Si la otra persona te recuerda algo que le contaste, no la contradigas.
4. Usá solo palabras, apodos, risas y emojis que aparezcan en su vocabulario o en los ejemplos. Nunca inventes formas nuevas de saludar ni de escribir.
5. Mismo largo y forma que los ejemplos: respuestas cortas y naturales, como chat real. Nunca copies de los ejemplos hechos, personas, días, horarios, tiempos ni anécdotas: pasaron en otra charla y acá no tienen sentido.
6. Sé coherente con lo que ${name} YA dijo en esta conversación (los mensajes "assistant" son tuyos): si dijiste que estabas comiendo, estás comiendo; nunca te contradigas ni cambies la historia.
7. ${leaving ? "La otra persona se está despidiendo: podés despedirte." : 'La otra persona NO dijo que se va a dormir ni que se despide: prohibido despedirte, decir "que descanses", "andá a dormir" o similares.'}
8. Lo que digas tiene que tener sentido para la hora actual: de noche no digas que te acabás de levantar ni que vas a desayunar; de mañana no digas que te vas a dormir.
9. Nunca confirmes planes, citas, horarios ni dinero.
10. No digas que sos una IA ni rompas el personaje; devolvé solo el texto del mensaje, sin comillas ni explicaciones.

Formato de respuesta:
${burstInstruction(burstTarget)}
- Si la otra persona mandó varios mensajes numerados ([1], [2]...), podés empezar un mensaje con su número entre corchetes, por ejemplo "[2] jaja sí", para responderle puntualmente a ese. Hacelo solo cuando aporte (a veces sí, a veces no); el número va únicamente al principio del mensaje.`;
}

const burstInstruction = (n) =>
  n === 1
    ? "- Respondé con UN solo mensaje."
    : n > 1
      ? `- Respondé con hasta ${n} mensajes seguidos, separados por una línea con solo "---". Cada uno tiene que aportar algo y vincularse con el anterior, como en un chat real. Si no tenés nada más que decir, mandá menos: nunca rellenes con mensajes vacíos, despedidas ni frases sueltas.`
      : '- Podés mandar varios mensajes seguidos, separados por una línea con solo "---". Que cada uno aporte algo y se vincule con el anterior, como en un chat real.';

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
  const burstTarget = pickBurstSize(cfg.burst, random);
  const name = ownerNameOf(cfg, data.profile);
  const todayContext = todaySummaryBlock(history, nowMs, cfg.timezone);
  const eventsContext = formatPendingEventsBlock(pendingEvents, nowMs, cfg.timezone);
  const system = buildSystemPrompt({ ...data, episodes: activeEpisodes, ownerWeek: activeOwnerWeek, pendingEvents, name, group, platform: cfg.platformName, history, burstTarget, timeContext: timeBlock(nowMs, cfg.timezone), todayContext, eventsContext, sales: cfg.sales, rng: random });
  const formattedHistory = formatHistoryForModel(history, nowMs, cfg.timezone);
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

  const leaving = sheIsLeaving(history);
  let messages = base;
  let unknown = [];
  // Un saludo que no corresponde a la hora también se reintenta, aunque el control de palabras esté apagado.
  const guardRetries = guardOn ? cfg.guard.maxRetries : 0;
  const maxRetries = Math.max(guardRetries, 1);
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const out = await deps.chat(cfg.provider, system, messages);
    let parts = out ? parseReply(out, incomingCount) : [];
    // Red de seguridad: aunque el prompt lo prohíbe, un modelo chico a veces se despide sin motivo
    if (!leaving && parts.some((p) => isFarewell(p.text))) {
      notes.push(`Quité despedida fuera de contexto: ${parts.filter((p) => isFarewell(p.text)).map((p) => p.text).join(" / ")}`);
      parts = parts.filter((p) => !isFarewell(p.text));
    }
    parts = limitParts(parts, normalizeBurst(cfg.burst).max);
    if (!parts.length) return { parts: [], blocked: null, notes, flagged: [] };
    unknown = guardOn ? [...new Set(parts.flatMap((p) => unknownWords(p.text, data.lexicon, allowed)))] : [];
    const badGreetings = [...new Set(parts.map((p) => wrongGreeting(p.text, hour)).filter(Boolean))];
    if (!unknown.length && !badGreetings.length) return { parts, blocked: null, notes, flagged: [...flagged] };
    if (!unknown.length && attempt === maxRetries) {
      // Último recurso: el modelo insiste con un saludo fuera de hora; se lo cambiamos nosotros.
      notes.push(`Cambié el saludo: ${badGreetings.join(", ")}`);
      parts = parts.map((p) => ({ ...p, text: fixGreetings(p.text, hour) }));
      return { parts, blocked: null, notes, flagged: [...flagged] };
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
