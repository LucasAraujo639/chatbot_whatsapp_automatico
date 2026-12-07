// Núcleo de los grupos, separado del de contactos porque las reglas son otras y más simples:
// el bot habla como máximo UNA vez cada `groups.intervalMin` minutos y en ese mensaje contesta
// lo que se dijo en el grupo mientras tanto. Sin seguimientos, sin debounce por contacto.
// Igual que conversation.js: no importa SDKs, disco ni red; todo llega por puertos.
import { formatIncoming, plainText } from "./reply-parser.js";
import { typingDelayMs, betweenBubblesMs } from "./pacing.js";
import { findSensitiveTopic } from "./topics.js";
import { isEmojiOnly } from "./intents.js";
import { updateEmotionState } from "./emotional-state.js";
import { CONTEXT_MESSAGES } from "./responder.js";

const STORED_MESSAGES = 60;
const MINUTE_MS = 60_000;
// Si el grupo estaba callado, se espera un poco antes de contestar para juntar los mensajes que siguen.
export const GATHER_MS = 20_000;

/**
 * @param {object} deps
 * @param {() => object} deps.getConfig
 * @param {(patch: object) => void} deps.updateConfig
 * @param {import("./conversation.js").HistoryStore} deps.history
 * @param {import("./conversation.js").Messenger} deps.messenger
 * @param {(history: Array, opts: object) => Promise<{ parts: Array, blocked: string[]|null }>} deps.respond
 */
export function createGroupService({
  getConfig,
  updateConfig,
  history,
  emotionsStore = null,
  messenger,
  respond,
  log = () => {},
  onChange = () => {},
  clock = {},
}) {
  const { now = () => Date.now(), random = Math.random, setTimer = setTimeout, clearTimer = clearTimeout } = clock;
  const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimer(r, ms)) : Promise.resolve());
  const state = new Map(); // id -> { pending: [{ text, ref, sender }], timer, address, lastTurnAt }

  const groupOf = (cfg, id) => cfg.groups?.list?.find((g) => g.id === id);
  const intervalMs = (cfg) => Math.max(0, Number(cfg.groups?.intervalMin) || 0) * MINUTE_MS;
  const stateOf = (id) => {
    if (!state.has(id)) state.set(id, { pending: [], timer: null, address: null, lastTurnAt: 0 });
    return state.get(id);
  };

  // Próximo turno del bot: X minutos después del último (tuyo o del bot), y nunca antes de juntar un poco.
  function schedule(id) {
    const st = stateOf(id);
    clearTimer(st.timer);
    const delay = Math.max(GATHER_MS, st.lastTurnAt + intervalMs(getConfig()) - now());
    st.timer = setTimer(() => flush(id).catch((e) => log("error", String(e.message || e), id)), delay);
  }

  function setGroupPaused(id, paused) {
    const cfg = getConfig();
    updateConfig({ groups: { ...cfg.groups, list: cfg.groups.list.map((g) => (g.id === id ? { ...g, paused } : g)) } });
    onChange();
  }

  async function sendParts(id, address, parts, quotable) {
    for (let i = 0; i < parts.length; i++) {
      const { text, replyTo } = parts[i];
      if (getConfig().dryRun) { log("dry", replyTo ? `↩ ${replyTo}: ${text}` : text, id); continue; }
      if (i > 0) await sleep(betweenBubblesMs(getConfig().typing, random));
      await messenger.showTyping(address, typingDelayMs(getConfig().typing, random, text));
      await messenger.send(address, text, { quoted: replyTo ? quotable[replyTo - 1] : undefined });
      log("out", replyTo ? `↩ ${replyTo}: ${text}` : text, id);
    }
  }

  async function flush(id) {
    const st = stateOf(id);
    st.timer = null;
    const cfg = getConfig();
    const group = groupOf(cfg, id);
    if (!st.pending.length || !group?.enabled || group.paused || cfg.paused) return;
    // Escribiste vos hace poco: tu mensaje cuenta como el turno, se espera al próximo.
    if (now() < st.lastTurnAt + intervalMs(cfg)) return schedule(id);

    const msgs = st.pending.splice(0);
    st.lastTurnAt = now(); // el turno se consume aunque el modelo falle: no se insiste antes de X minutos
    const texts = msgs.map((m) => `${m.sender}: ${m.text}`);
    const h = history.get(id);
    h.push({ role: "user", content: formatIncoming(texts), ts: now() });
    history.set(id, h.slice(-STORED_MESSAGES));

    const rawJoined = msgs.map((m) => m.text).join("\n");
    const topic = findSensitiveTopic(rawJoined, cfg.sensitiveTopics);
    if (topic) {
      setGroupPaused(id, true);
      history.save();
      log("alert", `Grupo pausado por tema: ${topic.label}`, id);
      if (cfg.ownerNumber) await messenger.notifyOwner(cfg.ownerNumber, `🤖 Pausé el bot en el grupo ${group.name || id} (${topic.label}):\n"${texts.join("\n")}"`);
      return;
    }

    if (emotionsStore) {
      const prevEmotion = emotionsStore.get(id, now());
      emotionsStore.set(id, updateEmotionState(prevEmotion, rawJoined, { nowMs: now(), msgCount: msgs.length }));
    }

    const { parts, blocked, skipped } = await respond(history.get(id).slice(-CONTEXT_MESSAGES), { incomingCount: msgs.length, contact: id, group: true });
    if (blocked) { history.save(); return log("alert", `Respuesta bloqueada en el grupo: usó palabras que no usás (${blocked.join(", ")}).`, id, blocked); }
    if (skipped) { history.save(); return log("info", "Mensajes irrelevantes en el grupo: el bot decidió no responder.", id); }
    if (!parts.length) { history.save(); return log("error", "El modelo no devolvió texto", id); }
    history.get(id).push({ role: "assistant", content: plainText(parts), ts: now() });
    history.save();
    await sendParts(id, st.address, parts, msgs.map((m) => m.ref));
    if (st.pending.length) schedule(id); // llegaron mensajes mientras se enviaba
  }

  /** Puerto de entrada: mensaje de un grupo. @param {import("./conversation.js").IncomingMessage & { group: { id: string }, senderName?: string }} msg */
  function receive(msg) {
    const id = msg.group.id;
    const group = groupOf(getConfig(), id);
    if (!group?.enabled) return;
    const st = stateOf(id);
    st.address = msg.address;
    if (msg.fromOwner) {
      // Escribiste vos en el grupo: se registra en el historial, cuenta como el turno y espera X minutos.
      const clean = String(msg.text ?? "").trim();
      if (clean) {
        const h = history.get(id);
        h.push({ role: "assistant", content: clean, ts: now(), manual: true });
        history.set(id, h.slice(-STORED_MESSAGES));
        history.save();
      }
      st.lastTurnAt = now();
      return log("info", `Escribiste vos en el grupo; el bot espera ${getConfig().groups.intervalMin} min para hablar.`, id);
    }
    const sender = msg.senderName || msg.senderLabel || "Alguien";
    if (isEmojiOnly(msg.text)) {
      log("in", `${sender}: ${msg.text} (ignorado: solo emojis)`, id);
      return;
    }
    st.pending.push({ text: msg.text, ref: msg.ref, sender });
    log("in", `${sender}: ${msg.text}`, id);
    if (!st.timer) schedule(id);
  }

  return { receive, setGroupPaused };
}
