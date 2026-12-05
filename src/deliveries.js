// Bandeja de entregas de packs (pagos por MercadoPago + link externo con aprobación manual).
// Reglas puras sin disco ni HTTP: la persistencia llega por `store` (src/adapters/deliveries-docs.js).

export const DELIVERY_STATUSES = ["pending", "sent", "rejected"];
export const DEFAULT_RECEIPT_REPLY = "Ahí enseguida te paso el link";
export const DEFAULT_DELIVERY_TEMPLATE = "Acá tenés tu {pack}: {url}";
export const DEFAULT_DELIVERY_FOLLOWUP = "que lo disfrutes mucho bb 🔥 después contame qué te pareció";
const MAX_ENTRIES = 100;

export class DeliveryError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/** Arma el mensaje de entrega reemplazando `{pack}` y `{url}`. Siempre incluye el link. */
export function formatDeliveryMessage(template, { packName = "", url = "" } = {}) {
  const base = (template || DEFAULT_DELIVERY_TEMPLATE).trim() || DEFAULT_DELIVERY_TEMPLATE;
  const withPack = base.replaceAll("{pack}", packName.trim() || "pack");
  if (withPack.includes("{url}")) return withPack.replaceAll("{url}", url);
  return url ? `${withPack}\n${url}` : withPack;
}

/**
 * Almacén en memoria respaldado por `load`/`save` (inyectados por el adaptador).
 * @param {{ load: () => Array<object>, save: (items: Array<object>) => void, now?: () => number }} deps
 */
export function createDeliveryStore({ load, save: persist, now = Date.now }) {
  let items = Array.isArray(load()) ? load() : [];
  let seq = 0;
  const save = () => persist(items);
  const nextId = () => `dlv_${now()}_${++seq}`;

  return {
    list: () => [...items].sort((a, b) => b.updatedAt - a.updatedAt),
    get: (id) => items.find((e) => e.id === id) ?? null,

    /** Registra un comprobante. Si ya hay uno pendiente del mismo contacto, le suma las capturas. */
    record({ contactId, username = "", name = "", attachments = [], text = "" }) {
      const at = now();
      const cid = String(contactId);
      const existing = items.find((e) => e.contactId === cid && e.status === "pending");
      if (existing) {
        existing.attachments = [...existing.attachments, ...attachments];
        if (text) existing.text = existing.text ? `${existing.text}\n${text}` : text;
        if (username) existing.username = username;
        if (name) existing.name = name;
        existing.updatedAt = at;
        save();
        return existing;
      }
      const entry = {
        id: nextId(),
        contactId: cid,
        username,
        name,
        attachments: [...attachments],
        text,
        status: "pending",
        packId: null,
        packName: "",
        deliveredUrl: "",
        deliveredText: "",
        createdAt: at,
        updatedAt: at,
      };
      items = [entry, ...items].slice(0, MAX_ENTRIES);
      save();
      return entry;
    },

    markSent(id, { packId = null, packName = "", deliveredUrl = "", deliveredText = "" }) {
      const e = items.find((x) => x.id === id);
      if (!e) return null;
      Object.assign(e, { status: "sent", packId, packName, deliveredUrl, deliveredText, updatedAt: now() });
      save();
      return e;
    },

    markRejected(id) {
      const e = items.find((x) => x.id === id);
      if (!e) return null;
      e.status = "rejected";
      e.updatedAt = now();
      save();
      return e;
    },

    remove(id) {
      const before = items.length;
      items = items.filter((x) => x.id !== id);
      if (items.length === before) return false;
      save();
      return true;
    },
  };
}

/**
 * Servicio de entregas de packs: recibe comprobantes, pausa el chat, y envía el link cuando aprobás.
 */
export function createDeliveryService({
  store,
  getConfig,
  messenger,
  recordHistory = () => {},
  setContactPaused = () => {},
  log = () => {},
  onChange = () => {},
}) {
  const salesOf = () => getConfig().sales ?? {};

  async function sendText(contactId, text, dryRun) {
    if (dryRun) { log("dry", text, contactId); return; }
    if (!messenger.isConnected()) throw new DeliveryError("Instagram no está conectado", 409);
    await messenger.send(messenger.addressFor(contactId), text);
    log("out", text, contactId);
  }

  async function recordReceipt({ contactId, username = "", name = "", attachments = [], text = "" }) {
    const cid = String(contactId);
    const entry = store.record({ contactId: cid, username, name, attachments, text });
    const cfg = getConfig();
    const label = username ? `@${username}` : name || cid;

    // Pausa el chat para que el bot no improvise mientras revisás el pago en MercadoPago.
    setContactPaused(cid, true);
    log("alert", `Comprobante recibido de ${label} — revisalo en Entregas`, cid);

    const reply = (cfg.sales?.receiptReply ?? DEFAULT_RECEIPT_REPLY).trim();
    if (reply) {
      try {
        await sendText(cid, reply, cfg.dryRun);
        recordHistory(cid, [
          { role: "user", content: text ? `[comprobante de pago] ${text}` : "[comprobante de pago]" },
          { role: "assistant", content: reply },
        ]);
      } catch (e) {
        log("error", `No se pudo confirmar recepción del comprobante: ${e.message}`, cid);
      }
    }
    onChange();
    return entry;
  }

  function resolveDelivery({ packId, url, message, followUp }) {
    const sales = salesOf();
    const pack = (sales.packs ?? []).find((p) => p.id === packId) ?? null;
    const finalUrl = String(url ?? pack?.url ?? "").trim();
    const custom = String(message ?? "").trim();
    if (!finalUrl && !custom) throw new DeliveryError("Falta el link externo del pack", 400);
    const finalText = custom || formatDeliveryMessage(sales.deliveryTemplate, { packName: pack?.name, url: finalUrl });
    const rawFollowUp = followUp !== undefined ? followUp : (sales.deliveryFollowUp ?? DEFAULT_DELIVERY_FOLLOWUP);
    const finalFollowUp = String(rawFollowUp ?? "").trim();
    return { pack, finalUrl, finalText, finalFollowUp };
  }

  async function sendDeliveryMessages(contactId, finalText, finalFollowUp, dryRun) {
    await sendText(contactId, finalText, dryRun);
    const sentEntries = [{ role: "assistant", content: finalText }];
    if (finalFollowUp) {
      await sendText(contactId, finalFollowUp, dryRun);
      sentEntries.push({ role: "assistant", content: finalFollowUp });
    }
    recordHistory(contactId, sentEntries);
  }

  async function approve(id, { packId, url, message, followUp } = {}) {
    const entry = store.get(id);
    if (!entry) throw new DeliveryError("Entrega no encontrada", 404);
    if (entry.status !== "pending") throw new DeliveryError("Esta entrega ya fue procesada", 409);

    const cfg = getConfig();
    const { pack, finalUrl, finalText, finalFollowUp } = resolveDelivery({ packId, url, message, followUp });
    await sendDeliveryMessages(entry.contactId, finalText, finalFollowUp, cfg.dryRun);
    const updated = store.markSent(id, {
      packId: pack?.id ?? null,
      packName: pack?.name ?? "",
      deliveredUrl: finalUrl,
      deliveredText: finalFollowUp ? `${finalText}\n---\n${finalFollowUp}` : finalText,
    });
    setContactPaused(entry.contactId, false);
    onChange();
    return updated;
  }

  function reject(id, { unpause = true } = {}) {
    const entry = store.get(id);
    if (!entry) throw new DeliveryError("Entrega no encontrada", 404);
    if (entry.status !== "pending") throw new DeliveryError("Esta entrega ya fue procesada", 409);
    const updated = store.markRejected(id);
    if (unpause) setContactPaused(entry.contactId, false);
    log("info", `Comprobante rechazado (${entry.username ? `@${entry.username}` : entry.contactId})`, entry.contactId);
    onChange();
    return updated;
  }

  async function sendManual({ contactId, username = "", name = "", packId, url, message, followUp } = {}) {
    const cid = String(contactId ?? "").trim();
    if (!cid) throw new DeliveryError("Falta el contacto destinatario", 400);
    const cfg = getConfig();
    const { pack, finalUrl, finalText, finalFollowUp } = resolveDelivery({ packId, url, message, followUp });
    await sendDeliveryMessages(cid, finalText, finalFollowUp, cfg.dryRun);
    const entry = store.record({ contactId: cid, username, name, attachments: [], text: "(envío manual)" });
    const updated = store.markSent(entry.id, {
      packId: pack?.id ?? null,
      packName: pack?.name ?? "",
      deliveredUrl: finalUrl,
      deliveredText: finalFollowUp ? `${finalText}\n---\n${finalFollowUp}` : finalText,
    });
    setContactPaused(cid, false);
    onChange();
    return updated;
  }

  function remove(id) {
    if (!store.remove(id)) throw new DeliveryError("Entrega no encontrada", 404);
    onChange();
  }

  return {
    list: () => store.list(),
    get: (id) => store.get(id),
    recordReceipt,
    approve,
    reject,
    sendManual,
    remove,
  };
}
