// Adaptador de la bandeja de desconocidos: la persiste como un documento (`<ns>/main`) del store.
import { createUnknownInbox } from "../unknown-inbox.js";

/** @param {import("./doc-store.js").DocStore} docs  @param {string} ns  Ej. wa:inbox, ig:inbox. */
export function createUnknownInboxDocs(docs, ns, { now } = {}) {
  return createUnknownInbox({
    load: () => structuredClone(docs.read(ns, "main", {})),
    save: (data) => docs.write(ns, "main", structuredClone(data)),
    ...(now && { now }),
  });
}
