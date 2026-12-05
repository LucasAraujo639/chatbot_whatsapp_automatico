// Sesión de WhatsApp (credenciales y claves de Signal de Baileys) guardada en el store en vez de en auth/.
// Reemplaza a `useMultiFileAuthState`: cada archivo que Baileys escribía es un documento `<ns>/<tipo>-<id>`.
// Los Buffers se guardan con el replacer de Baileys ({ type: "Buffer", data: base64 }) y se reviven al leer.
import { initAuthCreds, BufferJSON, proto } from "@whiskeysockets/baileys";

export const WA_AUTH_NS = "wa:auth";

// Mismo nombre que usaba Baileys para cada archivo (sin .json): así la migración desde auth/ es exacta.
const keyOf = (name) => name.replace(/\//g, "__").replace(/:/g, "-");
const toStored = (value) => JSON.parse(JSON.stringify(value, BufferJSON.replacer));
const fromStored = (value) => (value == null ? null : JSON.parse(JSON.stringify(value), BufferJSON.reviver));

/**
 * @param {import("./doc-store.js").DocStore} docs
 * @returns {{ state: { creds: object, keys: { get: Function, set: Function } }, saveCreds: () => Promise<void> }}
 */
export function useStoreAuthState(docs, ns = WA_AUTH_NS) {
  const creds = fromStored(docs.read(ns, "creds")) ?? initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        async get(type, ids) {
          const data = {};
          for (const id of ids) {
            let value = fromStored(docs.read(ns, keyOf(`${type}-${id}`)));
            if (type === "app-state-sync-key" && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
            data[id] = value;
          }
          return data;
        },
        async set(data) {
          for (const category in data) {
            for (const id in data[category]) {
              const value = data[category][id];
              const key = keyOf(`${category}-${id}`);
              if (value) docs.write(ns, key, toStored(value));
              else docs.remove(ns, key);
            }
          }
        },
      },
    },
    async saveCreds() { docs.write(ns, "creds", toStored(creds)); },
  };
}

/** Hay una sesión vinculada guardada (para arrancar el bot del usuario al iniciar el servidor). */
export const hasStoredSession = (docs, ns = WA_AUTH_NS) => !!docs.read(ns, "creds")?.registered || !!docs.read(ns, "creds")?.me;

/** Borra la sesión (cerrar sesión de WhatsApp). */
export const clearStoredSession = (docs, ns = WA_AUTH_NS) => docs.removeNamespace(ns);
