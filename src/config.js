// Config de un usuario: valores por defecto + lo que guardó, en el documento `config/main` del store.
import { createCipher, mapSecrets } from "./secrets.js";

export const CONFIG_NS = "config";
const CONFIG_KEY = "main";

export const DEFAULTS = {
  dryRun: true,
  paused: false,
  debounceMinSec: 6,
  debounceMaxSec: 10,
  manualPauseMin: 30,
  ownerNumber: "",
  ownerName: "", // tu nombre: el bot se presenta y habla como esta persona (vacío = el nombre del chat entrenado)
  timezone: "America/Argentina/Buenos_Aires", // zona horaria IANA para saludar y hablar acorde a la hora
  contacts: [], // { number, name, enabled, paused }
  provider: {
    baseUrl: "https://opencode.ai/inference/openai/v1",
    apiKey: "",
    model: "big-pickle",
    maxTokens: 200,
    temperature: 0.4, // baja: con modelos chicos, más creatividad = más inventos
  },
  // Ritmo de envío: mensajes seguidos por respuesta y segundos "escribiendo…" antes de cada uno (al azar entre min y max).
  burst: { min: 1, max: 3 },
  typing: { minSec: 2, maxSec: 6 },
  // Estilo de escritura: "informal" (chat relajado), "balanced" (equilibrado) o "formal".
  replyStyle: "informal",
  // Control de fidelidad: rechaza respuestas con palabras que el dueño nunca usa y las reintenta.
  guard: { enabled: true, maxRetries: 2 },
  // Seguimientos: el bot escribe solo si el contacto deja de contestar. Desactivado por defecto.
  followUp: {
    enabled: false,
    maxAttempts: 2,
    delaysMin: [20, 120, 360], // espera antes de cada intento (el último valor se repite)
    quietHours: { enabled: true, from: "00:00", to: "08:00" },
  },
  // Desconocidos: quien escribe sin estar en Contactos ni en la agenda cae en una bandeja y vos decidís
  // si se le manda UNA respuesta predeterminada (fija, o generada por el asistente de bienvenida).
  unknownInbox: {
    enabled: true,
    mode: "fixed", // "fixed" | "ai"
    fixedText: "Hola! Ahora no puedo contestar, te escribo apenas pueda.",
  },
  // Grupos: reglas propias, distintas a las de contactos. El bot habla como máximo una vez cada `intervalMin`
  // minutos y contesta lo que se dijo mientras tanto. list: { id, name, enabled, paused }
  groups: { intervalMin: 10, list: [] },
  // Instagram: un mundo aparte (src/instagram-bot.js). Lo que no se define acá se hereda del resto de la config
  // (modelo, tu nombre, zona horaria, ritmo, temas sensibles…): ver src/instagram-config.js.
  instagram: {
    dryRun: true,
    paused: false,
    accountId: "",       // id de tu cuenta profesional de Instagram (lo completa la validación del token)
    username: "",
    accessToken: "",     // token largo de la API de Instagram (vence a los 60 días; se renueva solo)
    tokenRefreshedAt: 0,
    appSecret: "",       // para verificar la firma de los webhooks
    verifyToken: "",     // el que pegás en Meta al suscribir el webhook
    apiVersion: "v23.0",
    contacts: [],        // { id (IGSID), username, name, enabled, paused }
    unknownInbox: { enabled: true, mode: "fixed", fixedText: "Hola! Ahora no puedo contestar, te escribo apenas pueda." },
    followUp: { enabled: false, maxAttempts: 2, delaysMin: [20, 120, 360], quietHours: { enabled: true, from: "00:00", to: "08:00" } },
    sales: {
      enabled: true,
      mercadopago: "",
      receiptReply: "Ahí enseguida te paso el link",
      deliveryTemplate: "Acá tenés tu {pack}: {url}",
      deliveryFollowUp: "que lo disfrutes mucho bb 🔥 después contame qué te pareció",
      packs: [], // { id, name, price, url }
    },
  },
  sensitiveTopics: [
    { id: "bot", label: "Preguntan si soy un bot", enabled: true, keywords: ["bot", "inteligencia artificial", "chatgpt", "robot", "sos una ia", "eres una ia"] },
    { id: "dinero", label: "Dinero", enabled: true, keywords: ["plata", "transferencia", "prestame", "préstamo", "deuda", "pagar", "cbu", "alias"] },
    { id: "emergencia", label: "Emergencias", enabled: true, keywords: ["emergencia", "hospital", "accidente", "urgente", "policía"] },
    { id: "emocional", label: "Temas emocionales fuertes", enabled: true, keywords: ["te amo", "terminemos", "dejemos", "cortamos", "tenemos que hablar", "embarazada"] },
    { id: "citas", label: "Coordinar encuentros", enabled: true, keywords: ["a qué hora nos vemos", "nos vemos hoy", "nos vemos mañana", "dónde nos vemos"] },
  ],
};

const isPlainObject = (x) => !!x && typeof x === "object" && !Array.isArray(x);
/** Merge recursivo de objetos planos (los arrays se reemplazan enteros). */
export function mergeDeep(base = {}, patch = {}) {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch ?? {})) out[k] = isPlainObject(v) && isPlainObject(base[k]) ? mergeDeep(base[k], v) : v;
  return out;
}

// Merge con un nivel de profundidad para los objetos de config anidados.
function merge(base, patch = {}) {
  return {
    ...base, ...patch,
    provider: { ...base.provider, ...(patch.provider || {}) },
    guard: { ...base.guard, ...(patch.guard || {}) },
    burst: { ...base.burst, ...(patch.burst || {}) },
    typing: { ...base.typing, ...(patch.typing || {}) },
    unknownInbox: { ...base.unknownInbox, ...(patch.unknownInbox || {}) },
    groups: { ...base.groups, ...(patch.groups || {}) },
    instagram: mergeDeep(base.instagram, patch.instagram),
    followUp: { ...base.followUp, ...(patch.followUp || {}), quietHours: { ...base.followUp.quietHours, ...(patch.followUp?.quietHours || {}) } },
  };
}

export { DEFAULT_OWNER_NAME, ownerNameOf } from "./owner.js";

/** Config guardada (con los secretos descifrados) mezclada con los valores por defecto. */
export function loadConfig(docs, cipher = createCipher(null)) {
  const saved = docs.read(CONFIG_NS, CONFIG_KEY, {});
  return merge(DEFAULTS, mapSecrets(saved && typeof saved === "object" ? saved : {}, cipher.decrypt));
}

/**
 * Config editable en caliente de un usuario. Las lecturas son síncronas (el doc-store es una caché) y cada
 * cambio se guarda en el store con los secretos cifrados.
 * @param {{ docs: import("./adapters/doc-store.js").DocStore, cipher?: ReturnType<typeof createCipher> }} opts
 */
export function createConfig({ docs, cipher = createCipher(null) }) {
  let current = loadConfig(docs, cipher);
  return {
    getConfig: () => current,
    updateConfig(patch) {
      current = merge(current, patch);
      docs.write(CONFIG_NS, CONFIG_KEY, mapSecrets(current, cipher.encrypt));
      return current;
    },
  };
}
