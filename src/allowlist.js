// Palabras que el dueño aprobó a mano ("sí, esta la uso"). Viven aparte del corpus entrenado
// para no perderse al reimportar el chat. Se guardan en el doc-store del usuario (`<ns>/allowlist`).
import { tokenize } from "./lexicon.js";

export const MAX_WORD_LENGTH = 40;

// Una sola palabra (letras/números); devuelve null si no es válida.
export function normalizeWord(raw) {
  const tokens = tokenize(String(raw ?? "").trim());
  const word = tokens.length === 1 ? tokens[0].toLowerCase() : null;
  return word && word.length <= MAX_WORD_LENGTH ? word : null;
}

/** @param {import("./adapters/doc-store.js").DocStore} docs  @param {string} ns  Namespace del estilo (wa:style, ig:style). */
export function createAllowlist(docs, ns) {
  const read = () => { const l = docs.read(ns, "allowlist", []); return Array.isArray(l) ? [...l] : []; };
  const write = (list) => docs.write(ns, "allowlist", list);
  return {
    list: read,
    add(raw) {
      const word = normalizeWord(raw);
      if (!word) return null;
      const list = read();
      return list.includes(word) ? list : write([...list, word].sort());
    },
    remove(raw) {
      const word = normalizeWord(raw);
      return write(read().filter((w) => w !== word));
    },
  };
}
