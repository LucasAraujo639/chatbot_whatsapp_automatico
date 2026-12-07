// Bot de WhatsApp de un usuario: conecta el núcleo (conversación, responder, desconocidos, asistente de bienvenida)
// con sus adaptadores (WhatsApp, documentos del usuario en el store, modelo) y expone el estado que muestra el panel.
// Es una factory: cada cuenta tiene el suyo (ver src/tenant.js). Acá se eligen las implementaciones; el núcleo
// solo conoce puertos. Para sumar otra plataforma: crear su adaptador en src/adapters/ y que llame a `receive`.
import { EventEmitter } from "node:events";
import { chat as defaultChat } from "./llm.js";
import { createChannelCore } from "./channel-core.js";
import { createGroupService } from "./group-chat.js";
import { createDocHistoryStore } from "./adapters/history-docs.js";
import { createUnknownInboxDocs } from "./adapters/unknown-inbox-docs.js";
import { createWhatsAppAdapter, createAddressBook, NotConnectedError } from "./adapters/whatsapp.js";
import { useStoreAuthState, clearStoredSession } from "./adapters/wa-auth-docs.js";
import { createUnknownService } from "./unknown-service.js";

export { NotConnectedError };
const LOG_LIMIT = 100; // entradas que se guardan en el log del panel

/**
 * @param {{ docs: import("./adapters/doc-store.js").DocStore,
 *           config: { getConfig: Function, updateConfig: Function },
 *           chat?: typeof defaultChat }} deps
 */
export function createWhatsAppBot({ docs, config, chat = defaultChat }) {
  const { getConfig, updateConfig } = config;
  const events = new EventEmitter();
  const state = { connection: "closed", qr: null, log: [] };

  function log(kind, text, contact, words) {
    const entry = { t: Date.now(), kind, text, contact, ...(words?.length && { words }) };
    state.log = [...state.log.slice(-(LOG_LIMIT - 1)), entry];
    events.emit("update");
  }

  // Núcleo común aislado bajo el namespace `wa` (sin cruzar estado ni procesos con Instagram ni otras redes).
  const core = createChannelCore({ ns: "wa", docs, getConfig, updateConfig, chat, log });
  const { allowlist, styles, styleFiles, greeterStore, eventsStore, emotionsStore, reply, greet, draft } = core;

  const whatsapp = createWhatsAppAdapter({
    log,
    addressBook: createAddressBook(docs),
    useAuthState: () => useStoreAuthState(docs),
    clearAuthState: () => clearStoredSession(docs),
    onConnection: (connection, qr) => { state.connection = connection; state.qr = qr; events.emit("update"); },
    // Los grupos tienen sus propias reglas (src/group-chat.js); nunca pasan por contactos ni desconocidos.
    onMessage: (msg) => (msg.group ? groupChat : conversation).receive(msg),
  });

  const unknown = createUnknownService({
    getConfig,
    inbox: createUnknownInboxDocs(docs, "wa:inbox"),
    messenger: whatsapp.messenger,
    draft,
    isInAddressBook: whatsapp.isInAddressBook,
    saveToAddressBook: whatsapp.saveToAddressBook,
    fetchProfile: whatsapp.fetchProfile,
    log,
    onChange: () => events.emit("update"),
  });

  const conversation = core.connectConversation({
    messenger: whatsapp.messenger,
    onUnknown: unknown.receive,
    onChange: () => events.emit("update"),
  });

  const groupChat = createGroupService({
    getConfig,
    updateConfig,
    history: createDocHistoryStore(docs, "wa:group-history"),
    emotionsStore,
    messenger: whatsapp.messenger,
    respond: reply,
    log,
    onChange: () => events.emit("update"),
  });

  return {
    events, state, allowlist, styles, styleFiles, greeterStore, eventsStore, emotionsStore, reply, greet,
    unknownInbox: unknown,
    start: () => whatsapp.start(),
    stop: () => { core.stopCore(); whatsapp.stop(); },
    logout: () => whatsapp.logout(),
    reconnect: () => whatsapp.reconnect(),
    listGroups: () => whatsapp.listGroups(),
    verifyNumber: (number) => whatsapp.verifyNumber(number),
    setContactPaused: (number, paused) => conversation.setContactPaused(number, paused),
  };
}
