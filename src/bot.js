// Composition root del bot: conecta el núcleo (conversación, responder, desconocidos, asistente de bienvenida)
// con sus adaptadores (WhatsApp, archivos en data/, modelo) y expone el estado que muestra el panel.
// Es el único lugar donde se eligen las implementaciones: el núcleo solo conoce puertos.
// Para sumar otra plataforma: crear su adaptador en src/adapters/ y que llame a `conversation.receive`.
import { EventEmitter } from "node:events";
import { getConfig, updateConfig } from "./config.js";
import { chat } from "./llm.js";
import { allowlist } from "./allowlist.js";
import { respond } from "./responder.js";
import { createConversationService } from "./conversation.js";
import { createGroupService } from "./group-chat.js";
import { createJsonHistoryStore } from "./adapters/history-file.js";
import { createStyleRegistry } from "./adapters/style-files.js";
import { createGreeterStore } from "./adapters/greeter-file.js";
import { createUnknownInboxFile } from "./adapters/unknown-inbox-file.js";
import { createWhatsAppAdapter, NotConnectedError } from "./adapters/whatsapp.js";
import { createUnknownService } from "./unknown-service.js";
import { draftGreeting, generateGreeting } from "./greeter.js";

const HISTORY_FILE = "data/history.json";
const UNKNOWN_FILE = "data/unknown-inbox.json";
const GROUP_HISTORY_FILE = "data/group-history.json";
const LOG_LIMIT = 100; // entradas que se guardan en el log del panel

export const events = new EventEmitter();
export const state = { connection: "closed", qr: null, log: [] };

function log(kind, text, contact, words) {
  const entry = { t: Date.now(), kind, text, contact, ...(words?.length && { words }) };
  state.log = [...state.log.slice(-(LOG_LIMIT - 1)), entry];
  events.emit("update");
}

// Estilo entrenado y asistente de bienvenida (disco) + modelo (HTTP), compartidos por el bot y el panel.
// Estilo general + estilos propios por contacto (data/contacts/<número>/).
export const styles = createStyleRegistry({ allowlist });
export const styleFiles = styles.general;
export const greeterStore = createGreeterStore();
const responderDeps = { getConfig, chat, load: styles.load, random: Math.random, now: Date.now };
const greeterDeps = { getConfig, chat, load: () => greeterStore.load(), profile: styleFiles.loadProfile };
/** `respond` ya conectado: lo usan la conversación real y el simulador del panel. */
export const reply = (history, opts) => respond(history, opts, responderDeps);
/** Saludo del asistente de bienvenida (botón "Probar" del panel). */
export const greet = (texts) => generateGreeting(texts, greeterDeps);

const whatsapp = createWhatsAppAdapter({
  log,
  onConnection: (connection, qr) => { state.connection = connection; state.qr = qr; events.emit("update"); },
  // Los grupos tienen sus propias reglas (src/group-chat.js); nunca pasan por contactos ni desconocidos.
  onMessage: (msg) => (msg.group ? groupChat : conversation).receive(msg),
});

const unknown = createUnknownService({
  getConfig,
  inbox: createUnknownInboxFile(UNKNOWN_FILE),
  messenger: whatsapp.messenger,
  draft: (texts) => draftGreeting(texts, greeterDeps),
  isInAddressBook: whatsapp.isInAddressBook,
  saveToAddressBook: whatsapp.saveToAddressBook,
  fetchProfile: whatsapp.fetchProfile,
  log,
  onChange: () => events.emit("update"),
});

const conversation = createConversationService({
  getConfig,
  updateConfig,
  history: createJsonHistoryStore(HISTORY_FILE),
  messenger: whatsapp.messenger,
  respond: reply,
  log,
  onUnknown: unknown.receive,
  onChange: () => events.emit("update"),
});

const groupChat = createGroupService({
  getConfig,
  updateConfig,
  history: createJsonHistoryStore(GROUP_HISTORY_FILE),
  messenger: whatsapp.messenger,
  respond: reply,
  log,
  onChange: () => events.emit("update"),
});

export const startBot = () => whatsapp.start();
export const listGroups = () => whatsapp.listGroups();
export const logoutBot = () => whatsapp.logout();
export const reconnectBot = () => whatsapp.reconnect();
export const stopBot = () => whatsapp.stop();
export const verifyNumber = (number) => whatsapp.verifyNumber(number);
export const setContactPaused = (number, paused) => conversation.setContactPaused(number, paused);
export const unknownInbox = unknown;
export { NotConnectedError };
