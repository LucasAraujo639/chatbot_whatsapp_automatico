// Adaptador de persistencia para el estado emocional por contacto (`<ns>/<contactId>`),
// guardado en PostgreSQL vía doc-store y aislado por red (`wa:emotions`, `ig:emotions`, …).
import { DEFAULT_EMOTION_STATE, normalizeEmotionState, applyTimeDecay } from "../emotional-state.js";

/**
 * @param {import("./doc-store.js").DocStore} docs
 * @param {string} ns  Ej. "wa:emotions", "ig:emotions".
 */
export function createEmotionStoreDocs(docs, ns) {
  const safe = (id) => {
    const n = String(id ?? "");
    if (!/^[\w-]+(@[\w.-]+)?$/.test(n)) throw new Error("Número de contacto inválido");
    return n;
  };

  function get(contactId, nowMs = Date.now()) {
    if (!contactId) return normalizeEmotionState(DEFAULT_EMOTION_STATE);
    const raw = docs.read(ns, safe(contactId), null);
    return raw ? applyTimeDecay(raw, nowMs) : normalizeEmotionState(DEFAULT_EMOTION_STATE);
  }

  function set(contactId, state) {
    const key = safe(contactId);
    const clean = normalizeEmotionState(state);
    docs.write(ns, key, clean);
    return clean;
  }

  function patch(contactId, partial, nowMs = Date.now()) {
    const current = get(contactId, nowMs);
    return set(contactId, { ...current, ...(partial && typeof partial === "object" ? partial : {}), updatedAt: nowMs });
  }

  function reset(contactId, nowMs = Date.now()) {
    return set(contactId, { ...DEFAULT_EMOTION_STATE, updatedAt: nowMs, turnCount: 0 });
  }

  return { get, set, patch, reset };
}
