// Bot de Instagram de un usuario: el mismo núcleo que WhatsApp (conversación, responder, desconocidos, asistente
// de bienvenida) conectado a sus propios adaptadores (API de Instagram y documentos `ig:*` del usuario).
// Es un mundo aparte: su config vive en `config.instagram`, y no comparte contactos, historial, bandeja ni estilo
// con WhatsApp. Lo único compartido es el modelo (proveedor) y los datos generales que Instagram no redefine.
import { EventEmitter } from "node:events";
import { chat as defaultChat } from "./llm.js";
import { createChannelCore } from "./channel-core.js";
import { createUnknownService } from "./unknown-service.js";
import { createUnknownInboxDocs } from "./adapters/unknown-inbox-docs.js";
import { createDeliveryStoreDocs } from "./adapters/deliveries-docs.js";
import { createDeliveryService } from "./deliveries.js";
import { createInstagramAdapter, isValidSignature, verifyChallenge as checkChallenge } from "./adapters/instagram.js";
import { instagramView, instagramPatch } from "./instagram-config.js";

const LOG_LIMIT = 100;

/**
 * @param {{ docs: import("./adapters/doc-store.js").DocStore,
 *           config: { getConfig: Function, updateConfig: Function },
 *           chat?: typeof defaultChat }} deps
 */
export function createInstagramBot({ docs, config, chat = defaultChat }) {
  const events = new EventEmitter();
  const state = { connection: "closed", username: "", error: "", log: [] };

  function log(kind, text, contact, words) {
    const entry = { t: Date.now(), kind, text, contact, ...(words?.length && { words }) };
    state.log = [...state.log.slice(-(LOG_LIMIT - 1)), entry];
    events.emit("update");
  }

  /** Config de Instagram tal como la ve el núcleo. */
  const igConfig = () => instagramView(config.getConfig());
  /** Guarda un cambio sobre la vista de Instagram (va a `config.instagram`). */
  const igUpdate = (patch) => { config.updateConfig(instagramPatch(patch)); return igConfig(); };

  // Mismo núcleo común que WhatsApp, pero 100% aislado bajo `ig:*` (sin cruzar procesos ni datos).
  const core = createChannelCore({ ns: "ig", docs, getConfig: igConfig, updateConfig: igUpdate, chat, log });
  const { allowlist, styles, styleFiles, greeterStore, history, eventsStore, emotionsStore, reply, greet, draft } = core;

  const recordHistory = (contactId, entries) => {
    const h = history.get(contactId);
    const nowMs = Date.now();
    for (const entry of entries) h.push({ ts: nowMs, ...entry });
    history.set(contactId, h.slice(-60));
    history.save();
  };

  const instagram = createInstagramAdapter({
    getConfig: igConfig,
    updateConfig: igUpdate,
    log,
    onConnection: (connection, info = {}) => {
      Object.assign(state, { connection, username: info.username ?? state.username, error: info.error ?? "" });
      events.emit("update");
    },
    onMessage: async (msg) => {
      if (!msg.fromOwner && msg.attachments?.length && igConfig().sales?.enabled !== false) {
        const contact = igConfig().contacts.find((c) => msg.phones.includes(c.number));
        await deliveries.recordReceipt({
          contactId: msg.address,
          username: msg.pushName,
          name: contact?.name || "",
          attachments: msg.attachments,
          text: msg.text,
        });
        return;
      }
      if (msg.text) conversation.receive(msg);
    },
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
    inbox: createUnknownInboxDocs(docs, "ig:inbox"),
    messenger: instagram.messenger,
    draft,
    isInAddressBook: () => false,
    saveToAddressBook: async (id, name) => addContact(id, name),
    fetchProfile: instagram.fetchProfile,
    log,
    onChange: () => events.emit("update"),
    platformName: "Instagram",
  });

  const conversation = core.connectConversation({
    messenger: instagram.messenger,
    onUnknown: unknown.receive,
    onChange: () => events.emit("update"),
    findContact: (contacts, ids) => contacts.find((c) => ids.includes(c.number)),
  });

  const deliveries = createDeliveryService({
    store: createDeliveryStoreDocs(docs, "ig:deliveries"),
    getConfig: igConfig,
    messenger: instagram.messenger,
    recordHistory,
    setContactPaused: (id, paused) => conversation.setContactPaused(id, paused),
    log,
    onChange: () => events.emit("update"),
  });

  /**
   * POST del webhook. Devuelve false si la firma no es válida (no se procesa nada).
   * @param {Buffer} rawBody  Cuerpo tal cual llegó (la firma se calcula sobre los bytes).
   */
  function receiveWebhook(rawBody, signature) {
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

  return {
    events, state, igConfig, igUpdate, allowlist, styles, styleFiles, greeterStore, eventsStore, emotionsStore, reply, greet,
    unknownInbox: unknown, deliveries,
    /** Hay algo para conectar (token cargado). */
    isConfigured: () => !!igConfig().accessToken,
    startInstagram: () => instagram.start(),
    stopInstagram: () => { core.stopCore(); instagram.stop(); },
    reconnectInstagram: () => instagram.reconnect(),
    setContactPaused: (id, paused) => conversation.setContactPaused(id, paused),
    /** GET de suscripción del webhook: el challenge, o null si el verify token no coincide. */
    verifyChallenge: (query) => checkChallenge(query, igConfig().verifyToken),
    receiveWebhook,
  };
}
