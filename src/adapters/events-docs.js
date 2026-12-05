// Adaptador de persistencia para la agenda de eventos de cada contacto (`<ns>/<contactId>`),
// aislado por red (`wa:events`, `ig:events`, `<futura>:events`).

/**
 * @param {import("./doc-store.js").DocStore} docs
 * @param {string} ns  Ej. "wa:events", "ig:events".
 */
export function createEventStoreDocs(docs, ns) {
  const safe = (id) => {
    const n = String(id ?? "");
    if (!/^[\w-]+(@[\w.-]+)?$/.test(n)) throw new Error("Número de contacto inválido");
    return n;
  };

  function get(contactId) {
    if (!contactId) return [];
    const raw = docs.read(ns, safe(contactId), []);
    return Array.isArray(raw) ? raw : [];
  }

  function set(contactId, events) {
    const key = safe(contactId);
    const clean = Array.isArray(events) ? events : [];
    docs.write(ns, key, clean);
    return clean;
  }

  function clear(contactId) {
    const key = safe(contactId);
    docs.write(ns, key, []);
    return [];
  }

  function listContacts() {
    return typeof docs.keys === "function" ? docs.keys(ns) : [];
  }

  return { get, set, clear, listContacts };
}
