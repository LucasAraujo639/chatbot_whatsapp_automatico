// Núcleo compartido de un canal/red (WhatsApp, Instagram o cualquier red futura):
// instancia sobre un namespace aislado (`wa`, `ig`, `tg`…) el estilo, historial, memoria duradera + episódica,
// contexto semanal propio, agenda proactiva de eventos, responder y asistente de bienvenida.
// Las redes comparten el 100% de esta lógica pero NO comparten estado ni procesos entre sí.
import { chat as defaultChat } from "./llm.js";
import { createAllowlist } from "./allowlist.js";
import { respond } from "./responder.js";
import { createConversationService } from "./conversation.js";
import { createMemoryUpdater } from "./contact-memory.js";
import { draftGreeting, generateGreeting } from "./greeter.js";
import { createDocHistoryStore } from "./adapters/history-docs.js";
import { createStyleRegistry } from "./adapters/style-docs.js";
import { createGreeterStore } from "./adapters/greeter-docs.js";
import { createEventStoreDocs } from "./adapters/events-docs.js";
import { createEmotionStoreDocs } from "./adapters/emotions-docs.js";

/**
 * @param {object} opts
 * @param {string} opts.ns                      Prefijo aislado de la red (ej. "wa", "ig", "tg").
 * @param {import("./adapters/doc-store.js").DocStore} opts.docs
 * @param {() => object} opts.getConfig
 * @param {(patch: object) => void} opts.updateConfig
 * @param {typeof defaultChat} [opts.chat]
 * @param {Function} [opts.log]
 * @param {object} [opts.clock]
 */
export function createChannelCore({
  ns,
  docs,
  getConfig,
  updateConfig,
  chat = defaultChat,
  log = () => {},
  clock = {},
}) {
  const allowlist = createAllowlist(docs, `${ns}:style`);
  const styles = createStyleRegistry({ docs, ns: `${ns}:style`, allowlist });
  const styleFiles = styles.general;
  const greeterStore = createGreeterStore(docs, `${ns}:greeter`);
  const history = createDocHistoryStore(docs, `${ns}:history`);
  const eventsStore = createEventStoreDocs(docs, `${ns}:events`);
  const emotionsStore = createEmotionStoreDocs(docs, `${ns}:emotions`);

  const loadForResponder = (contactId, dateKey) => ({
    ...styles.load(contactId, dateKey),
    pendingEvents: contactId ? eventsStore.get(contactId) : [],
    emotionState: contactId ? emotionsStore.get(contactId, (clock.now ?? Date.now)()) : null,
  });

  const responderDeps = {
    getConfig,
    chat,
    load: loadForResponder,
    random: clock.random ?? Math.random,
    now: clock.now ?? Date.now,
  };
  const greeterDeps = {
    getConfig,
    chat,
    load: () => greeterStore.load(),
    profile: styleFiles.loadProfile,
  };

  const reply = (h, opts) => respond(h, opts, responderDeps);
  const greet = (texts) => generateGreeting(texts, greeterDeps);
  const draft = (texts) => draftGreeting(texts, greeterDeps);

  let activeConversation = null;
  let activeUpdater = null;

  /** Conecta el servicio de conversación al adaptador `messenger` propio de la red. */
  function connectConversation({ messenger, onUnknown, onChange = () => {}, findContact }) {
    let convRef = null;
    const memoryUpdater = createMemoryUpdater({
      readMemory: styles.readMemory,
      writeMemory: styles.writeMemory,
      readEpisodes: styles.readEpisodes,
      writeEpisodes: styles.writeEpisodes,
      readAbout: styleFiles.readAbout,
      readOwnerWeek: styles.readOwnerWeek,
      writeOwnerWeek: styles.mergeOwnerWeek,
      readEvents: eventsStore.get,
      onEventsExtracted: (id, extracted, nowMs, timezone) => {
        convRef?.events?.upsertExtracted(id, extracted, nowMs, timezone);
      },
      getConfig,
      chat,
      log,
      ...clock,
    });

    const conversation = createConversationService({
      getConfig,
      updateConfig,
      history,
      eventsStore,
      emotionsStore,
      messenger,
      respond: reply,
      log,
      onUnknown,
      onChange,
      onReplySent: memoryUpdater.onTurn,
      clock,
      ...(findContact && { findContact }),
    });

    convRef = conversation;
    activeConversation = conversation;
    activeUpdater = memoryUpdater;
    return conversation;
  }

  function stopCore() {
    activeUpdater?.stop?.();
    activeConversation?.stop?.();
  }

  return {
    allowlist,
    styles,
    styleFiles,
    greeterStore,
    history,
    eventsStore,
    emotionsStore,
    reply,
    greet,
    draft,
    connectConversation,
    stopCore,
  };
}
