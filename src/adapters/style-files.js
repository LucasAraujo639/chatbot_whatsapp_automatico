// Adaptador del estilo entrenado: guarda y lee en disco el perfil, el corpus, el léxico y "Datos sobre vos".
// El núcleo (responder.js, greeter.js) solo ve `load()` / `loadProfile()`; acá vive todo el acceso a archivos.
import fs from "node:fs";
import path from "node:path";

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
 * @param {{ dir?: string, allowlist?: { list: () => string[] } }} opts
 */
export function createStyleFiles({ dir = "data", allowlist = { list: () => [] } } = {}) {
  const PROFILE = path.join(dir, "style-profile.json");
  const CORPUS = path.join(dir, "style-corpus.json");
  const LEXICON = path.join(dir, "style-lexicon.json");
  const ABOUT = path.join(dir, "about-me.md");

  // Lee un JSON y lo cachea hasta que cambie el archivo (se consulta en cada respuesta).
  const cache = new Map();
  function readJson(file) {
    try {
      const mtime = fs.statSync(file).mtimeMs;
      if (cache.get(file)?.mtime !== mtime) cache.set(file, { mtime, data: JSON.parse(fs.readFileSync(file, "utf8")) });
      return cache.get(file).data;
    } catch { return null; }
  }
  const writeJson = (file, data, indent) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(data, null, indent)); };

  const loadProfile = () => {
    const p = readJson(PROFILE);
    return p?.examples ? { ...p, examples: withThem(p.examples) } : p;
  };
  const loadCorpus = () => withThem(readJson(CORPUS));
  const loadLexicon = () => readJson(LEXICON);
  const readAbout = () => (fs.existsSync(ABOUT) ? fs.readFileSync(ABOUT, "utf8") : "");

  return {
    /** @returns {StyleData} */
    load: () => ({ about: readAbout(), profile: loadProfile(), corpus: loadCorpus(), lexicon: loadLexicon(), allowlist: allowlist.list() }),
    loadProfile,
    loadCorpus,
    loadLexicon,
    /** Guarda lo que arma `buildProfile` (src/style.js) y devuelve el perfil. */
    saveProfile({ profile, corpus, lexicon }) {
      writeJson(CORPUS, corpus);
      writeJson(LEXICON, lexicon);
      writeJson(PROFILE, profile, 2);
      return profile;
    },
    readAbout,
    writeAbout: (text) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(ABOUT, text || ""); },
  };
}
