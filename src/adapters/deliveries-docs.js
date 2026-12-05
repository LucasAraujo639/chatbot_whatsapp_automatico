// Adaptador de la bandeja de entregas: la persiste como un documento (`<ns>/main`) del store.
import { createDeliveryStore } from "../deliveries.js";

/** @param {import("./doc-store.js").DocStore} docs  @param {string} ns  Ej. ig:deliveries. */
export function createDeliveryStoreDocs(docs, ns, { now } = {}) {
  return createDeliveryStore({
    load: () => structuredClone(docs.read(ns, "main", [])),
    save: (items) => docs.write(ns, "main", structuredClone(items)),
    ...(now && { now }),
  });
}
