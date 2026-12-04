// Adaptador de HistoryStore: el historial de cada contacto es un documento (`<ns>/<id del contacto>`) del store.
// `get` devuelve el array en caché (el núcleo lo modifica en el lugar) y `save` guarda los que se tocaron.

/** @param {import("./doc-store.js").DocStore} docs  @param {string} ns  Ej. wa:history, wa:group-history, ig:history. */
export function createDocHistoryStore(docs, ns) {
  const touched = new Set();
  return {
    get(id) {
      touched.add(id);
      const h = docs.read(ns, id);
      return Array.isArray(h) ? h : docs.write(ns, id, []);
    },
    set(id, messages) { touched.add(id); docs.write(ns, id, messages); },
    save() {
      for (const id of touched) docs.write(ns, id, docs.read(ns, id, []));
      touched.clear();
    },
  };
}
