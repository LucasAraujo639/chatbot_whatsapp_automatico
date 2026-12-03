// Composition root de Instagram: el mismo núcleo que WhatsApp (conversación, responder, desconocidos, asistente
// de bienvenida) conectado a sus propios adaptadores (API de Instagram y archivos en data/instagram/).
// Es un mundo aparte: su config vive en `config.instagram`, y no comparte contactos, historial, bandeja ni estilo
// con WhatsApp. Lo único compartido es el modelo (proveedor) y los datos generales que Instagram no redefine.
import { EventEmitter } from "node:events";
import { getConfig, updateConfig } from "./config.js";
import { chat } from "./llm.js";
import { createAllowlist } from "./allowlist.js";
import { respond } from "./responder.js";
import { createConversationService } from "./conversation.js";
import { createUnknownService } from "./unknown-service.js";
import { draftGreeting, generateGreeting } from "./greeter.js";
import { createJsonHistoryStore } from "./adapters/history-file.js";
import { createStyleRegistry } from "./adapters/style-files.js";
import { createGreeterStore } from "./adapters/greeter-file.js";
import { createUnknownInboxFile } from "./adapters/unknown-inbox-file.js";
import { createInstagramAdapter, isValidSignature, verifyChallenge as checkChallenge } from "./adapters/instagram.js";
import { instagramView, instagramPatch } from "./instagram-config.js";

const DIR = "data/instagram";
const LOG_LIMIT = 100;

export const events = new EventEmitter();
export const state = { connection: "closed", username: "", error: "", log: [] };

function log(kind, text, contact, words) {
  const entry = { t: Date.now(), kind, text, contact, ...(words?.length && { words }) };
  state.log = [...state.log.slice(-(LOG_LIMIT - 1)), entry];
  events.emit("update");
}

/** Config de Instagram tal como la ve el núcleo. */
export const igConfig = () => instagramView(getConfig());
/** Guarda un cambio sobre la vista de Instagram (va a `config.instagram`). */
export const igUpdate = (patch) => { updateConfig(instagramPatch(patch)); return igConfig(); };

// Estilo propio de Instagram: general en data/instagram/, por usuario en data/instagram/contacts/<igsid>/.
export const allowlist = createAllowlist(`${DIR}/style-allowlist.json`);
export const styles = createStyleRegistry({ dir: DIR, allowlist });
export const styleFiles = styles.general;
export const greeterStore = createGreeterStore(`${DIR}/greeter.json`);
const responderDeps = { getConfig: igConfig, chat, load: styles.load, random: Math.random, now: Date.now };
const greeterDeps = { getConfig: igConfig, chat, load: () => greeterStore.load(), profile: styleFiles.loadProfile };
/** `respond` conectado al estilo de Instagram (conversación real y simulador del panel). */
export const reply = (history, opts) => respond(history, opts, responderDeps);
export const greet = (texts) => generateGreeting(texts, greeterDeps);

const instagram = createInstagramAdapter({
  getConfig: igConfig,
  updateConfig: igUpdate,
  log,
  onConnection: (connection, info = {}) => {
    Object.assign(state, { connection, username: info.username ?? state.username, error: info.error ?? "" });
    events.emit("update");
  },
  onMessage: (msg) => conversation.receive(msg),
});

// "Agendar" en Instagram = sumarlo a Contactos de Instagram (no hay agenda de teléfono).
function addContact(id, name) {
  const cfg = igConfig();
  if (cfg.contacts.some((c) => c.number === id)) return;
  const entry = unknown.list().find((e) => e.id === id);
  const username = entry?.pushName || "";
  igUpdate({ contacts: [...cfg.contacts, { number: id, username, name, enabled: true, paused: false }] });
}

const unknown = createUnknownService({
  getConfig: igConfig,
  inbox: createUnknownInboxFile(`${DIR}/unknown-inbox.json`),
  messenger: instagram.messenger,
  draft: (texts) => draftGreeting(texts, greeterDeps),
  isInAddressBook: () => false,
  saveToAddressBook: async (id, name) => addContact(id, name),
  fetchProfile: instagram.fetchProfile,
  log,
  onChange: () => events.emit("update"),
  platformName: "Instagram",
});

const conversation = createConversationService({
  getConfig: igConfig,
  updateConfig: igUpdate,
  history: createJsonHistoryStore(`${DIR}/history.json`),
  messenger: instagram.messenger,
  respond: reply,
  log,
  onUnknown: unknown.receive,
  onChange: () => events.emit("update"),
  findContact: (contacts, ids) => contacts.find((c) => ids.includes(c.number)),
});

export const startInstagram = () => instagram.start();
export const stopInstagram = () => instagram.stop();
export const reconnectInstagram = () => instagram.reconnect();
export const setContactPaused = (id, paused) => conversation.setContactPaused(id, paused);
export const unknownInbox = unknown;

/** GET de suscripción del webhook: el challenge, o null si el verify token no coincide. */
export const verifyChallenge = (query) => checkChallenge(query, igConfig().verifyToken);

/**
 * POST del webhook. Devuelve false si la firma no es válida (no se procesa nada).
 * @param {Buffer} rawBody  Cuerpo tal cual llegó (la firma se calcula sobre los bytes).
 */
export function receiveWebhook(rawBody, signature) {
  if (!isValidSignature(rawBody, signature, igConfig().appSecret)) {
    // Diagnóstico: Meta está mandando eventos pero no coinciden con el app secret cargado.
    log("error", "Llegó un webhook de Meta con firma inválida: revisá el App secret en Ajustes (con el login unificado es la Clave secreta de la app en Configuración → Básica; con el de Instagram, la Clave secreta de la app de Instagram).");
    return false;
  }
  let payload;
  try { payload = JSON.parse(rawBody.toString("utf8")); } catch { return false; }
  instagram.handleWebhook(payload).catch((e) => log("error", String(e.message || e)));
  return true;
}
