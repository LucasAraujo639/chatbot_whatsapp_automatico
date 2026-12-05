// Adaptador del asistente de bienvenida: sus instrucciones y reglas son un documento (`<ns>/main`) del store.
import { sanitizeGreeter } from "../greeter.js";

/** @param {import("./doc-store.js").DocStore} docs  @param {string} ns  Ej. wa:greeter, ig:greeter. */
export function createGreeterStore(docs, ns) {
  return {
    load: () => sanitizeGreeter(docs.read(ns, "main", {}) ?? {}),
    save: (raw) => docs.write(ns, "main", sanitizeGreeter(raw)),
  };
}
