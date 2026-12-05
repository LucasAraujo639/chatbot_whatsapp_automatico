// Manejo de la API key del proveedor de IA: el panel nunca ve la clave real, solo una versión enmascarada.
// Funciones puras (sin acceso a config ni a disco) para poder testearlas.
const MASK = "••••";

export const maskApiKey = (key) => (key ? MASK + key.slice(-4) : "");
const isMasked = (key) => !key || key.startsWith(MASK);

// Config lista para mandar al panel: igual a la real pero con la clave enmascarada.
export const publicConfig = (cfg) => ({ ...cfg, provider: { ...cfg.provider, apiKey: maskApiKey(cfg.provider.apiKey) } });

const sameUrl = (a, b) => (a ?? "").trim().replace(/\/+$/, "") === (b ?? "").trim().replace(/\/+$/, "");

// Si el panel reenvía la clave enmascarada, se descarta para no pisar la real al guardar.
// Pero si cambia la URL base, la clave guardada NO se lleva al servidor nuevo: hay que cargarla de nuevo
// (si no, cambiar la URL alcanzaría para mandarle tu clave a cualquier dominio).
export function withoutMaskedKey(patch = {}, saved = {}) {
  if (!patch.provider) return patch;
  const { apiKey, ...provider } = patch.provider;
  const urlChanged = provider.baseUrl !== undefined && !sameUrl(provider.baseUrl, saved.baseUrl);
  if (!isMasked(apiKey)) return { ...patch, provider: { ...provider, apiKey } };
  if (urlChanged) return { ...patch, provider: { ...provider, apiKey: "" } };
  if (apiKey === undefined || apiKey.startsWith(MASK)) return { ...patch, provider };
  return patch; // clave vacía a propósito: se borra
}

// Proveedor a usar para probar conexión/modelos: lo que mandó el panel sobre lo guardado. La clave guardada
// solo se usa si vino enmascarada o vacía Y la URL base es la misma que la guardada.
export function resolveProvider(saved, override) {
  const merged = { ...saved, ...override };
  if (!isMasked(override?.apiKey)) return merged;
  return { ...merged, apiKey: sameUrl(merged.baseUrl, saved.baseUrl) ? saved.apiKey : "" };
}
