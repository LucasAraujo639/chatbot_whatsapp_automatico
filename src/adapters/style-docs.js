// Adaptador del estilo entrenado: perfil, corpus, léxico y "Datos sobre vos" como documentos del store
// (`<ns>/profile`, `<ns>/corpus`…; los de un contacto, `<ns>/contacts/<id>/profile`…).
// El núcleo (responder.js, greeter.js) solo ve `load()` / `loadProfile()`.

import { normalizeFacts, normalizeEpisodes } from "../contact-memory.js";
import { normalizeOwnerWeek, mergeOwnerWeek } from "../owner-context.js";

/**
 * Puerto de salida del responder: lo que necesita para armar el prompt.
 * @typedef {object} StyleData
 * @property {string} about         "Datos sobre vos" (texto libre del dueño).
 * @property {object|null} profile  Perfil de estilo (stats, ejemplos).
 * @property {Array|null} corpus    Pares "contacto → dueño".
 * @property {object|null} lexicon  Vocabulario del dueño.
 * @property {string[]} allowlist   Palabras extra aprobadas a mano.
 */

// Datos entrenados con versiones viejas guardaban el lado del contacto como `her`: se leen igual.
const migrated = new WeakMap();
const withThem = (list) => {
  if (!Array.isArray(list) || !list.some((p) => "her" in p)) return list;
  if (!migrated.has(list)) migrated.set(list, list.map(({ her, ...p }) => ({ them: her, ...p })));
  return migrated.get(list);
};

/**
 * @param {{ docs: import("./doc-store.js").DocStore, ns: string, prefix?: string, allowlist?: { list: () => string[] } }} opts
 */
export function createStyleDocs({ docs, ns, prefix = "", allowlist = { list: () => [] } }) {
  const read = (name) => docs.read(ns, prefix + name, null);

  const loadProfile = () => {
    const p = read("profile");
    return p?.examples ? { ...p, examples: withThem(p.examples) } : p;
  };
  const loadCorpus = () => withThem(read("corpus"));
  const loadLexicon = () => read("lexicon");
  const readAbout = () => read("about") ?? "";
  const readWeek = (nowDateKey = "") => normalizeOwnerWeek(read("week") ?? [], { nowDateKey });
  const writeWeek = (items, nowDateKey = "") => {
    const clean = normalizeOwnerWeek(items, { nowDateKey, defaultDateKey: nowDateKey, defaultSource: "manual" });
    docs.write(ns, prefix + "week", clean);
    return clean;
  };
  const mergeWeek = (items, nowDateKey = "") => {
    const merged = mergeOwnerWeek(readWeek(nowDateKey), items, { nowDateKey });
    docs.write(ns, prefix + "week", merged);
    return merged;
  };

  return {
    /** @returns {StyleData} */
    load: () => ({ about: readAbout(), profile: loadProfile(), corpus: loadCorpus(), lexicon: loadLexicon(), allowlist: allowlist.list() }),
    loadProfile,
    loadCorpus,
    loadLexicon,
    /** Guarda lo que arma `buildProfile` (src/style.js) y devuelve el perfil. */
    saveProfile({ profile, corpus, lexicon }) {
      docs.write(ns, prefix + "corpus", corpus);
      docs.write(ns, prefix + "lexicon", lexicon);
      docs.write(ns, prefix + "profile", profile);
      return profile;
    },
    readAbout,
    writeAbout: (text) => { docs.write(ns, prefix + "about", String(text || "")); },
    readWeek,
    writeWeek,
    mergeWeek,
    /** Borra perfil, corpus y léxico (no "Datos sobre vos" ni "Tu semana"). */
    deleteProfile: () => { for (const n of ["profile", "corpus", "lexicon"]) docs.remove(ns, prefix + n); },
  };
}

/**
 * Estilos por contacto: cada contacto puede tener su propio estilo entrenado en `<ns>/contacts/<id>/…`
 * (mismos documentos que el general + `notes` con cómo le hablás). Sin estilo propio, usa el general.
 * "Datos sobre vos" y las palabras permitidas son siempre los generales.
 * @param {{ docs: import("./doc-store.js").DocStore, ns: string, allowlist?: { list: () => string[] } }} opts
 */
export function createStyleRegistry({ docs, ns, allowlist = { list: () => [] } }) {
  const general = createStyleDocs({ docs, ns, allowlist });
  // El id arma la clave del documento: solo un número de teléfono, un IGSID o el id de un grupo (120363…@g.us).
  const safe = (id) => {
    const n = String(id ?? "");
    if (!/^[\w-]+(@[\w.-]+)?$/.test(n)) throw new Error("Número de contacto inválido");
    return n;
  };
  const prefixOf = (id) => `contacts/${safe(id)}/`;
  const stores = new Map();
  const forContact = (id) => {
    const n = safe(id);
    if (!stores.has(n)) stores.set(n, createStyleDocs({ docs, ns, prefix: prefixOf(n), allowlist }));
    return stores.get(n);
  };
  const readNotes = (id) => (id ? docs.read(ns, prefixOf(id) + "notes", "") : "");
  const readMemory = (id) => {
    if (!id) return [];
    const raw = docs.read(ns, prefixOf(id) + "memory", []);
    return Array.isArray(raw) ? raw : [];
  };
  const writeMemory = (id, facts) => {
    const clean = normalizeFacts(facts);
    docs.write(ns, prefixOf(id) + "memory", clean);
    return clean;
  };
  const readEpisodes = (id, nowDateKey = "") => {
    if (!id) return [];
    const raw = docs.read(ns, prefixOf(id) + "episodes", []);
    return normalizeEpisodes(raw, { nowDateKey });
  };
  const writeEpisodes = (id, episodes, nowDateKey = "") => {
    const clean = normalizeEpisodes(episodes, { nowDateKey, defaultDateKey: nowDateKey });
    docs.write(ns, prefixOf(id) + "episodes", clean);
    return clean;
  };
  const hasOwnStyle = (id) => !!id && !!forContact(id).loadProfile();

  return {
    general,
    forContact,
    hasOwnStyle,
    readNotes,
    writeNotes: (id, text) => { docs.write(ns, prefixOf(id) + "notes", String(text || "")); },
    readMemory,
    writeMemory,
    readEpisodes,
    writeEpisodes,
    readOwnerWeek: general.readWeek,
    writeOwnerWeek: general.writeWeek,
    mergeOwnerWeek: general.mergeWeek,
    /** Borra el estilo propio (conserva las notas y la memoria): el contacto vuelve a usar el general. */
    deleteContactStyle: (id) => forContact(id).deleteProfile(),
    /** @returns {StyleData & { notes: string, memory: string[], episodes: Array, ownerWeek: Array, ownStyle: boolean }} */
    load(id, nowDateKey = "") {
      const own = hasOwnStyle(id);
      const base = (own ? forContact(id) : general).load();
      return {
        ...base,
        about: general.readAbout(),
        ownerWeek: general.readWeek(nowDateKey),
        notes: readNotes(id),
        memory: readMemory(id),
        episodes: readEpisodes(id, nowDateKey),
        ownStyle: own,
      };
    },
  };
}
