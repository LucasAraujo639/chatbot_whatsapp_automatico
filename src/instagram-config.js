// Config del mundo Instagram, vista desde el núcleo. Funciones puras (sin disco): las conecta src/instagram-bot.js.
// En la config de la cuenta vive bajo la clave `instagram`; lo que no define se hereda del resto de la config
// (modelo, tu nombre, zona horaria, ritmo, temas sensibles…). Así Instagram nunca pisa la config de WhatsApp.
import { mergeDeep } from "./config.js";
import { maskApiKey } from "./provider-config.js";

const MASK = "••••";
const SECRETS = ["accessToken", "appSecret"];
// Claves que son de WhatsApp y no tienen sentido en Instagram (no se mezclan en la vista ni se guardan).
const WHATSAPP_ONLY = ["groups", "ownerNumber"];
// El modelo y su API key se configuran una sola vez, en la pestaña Modelo (config general).
const SHARED_ONLY = ["provider", "instagram"];
// Se calculan en la vista: no se guardan.
const DERIVED = ["platformName"];

/** Contacto guardado ({ id }) → contacto como lo ve el núcleo ({ number }: la clave del contacto). */
const toCore = (c) => ({ ...c, number: c.id });
const fromCore = ({ number, ...c }) => ({ ...c, id: String(c.id ?? number) });

/** Config que usa el núcleo para Instagram: la general + lo propio de Instagram encima. */
export function instagramView(global) {
  // Los contactos de WhatsApp nunca se mezclan: Instagram tiene los suyos.
  const base = Object.fromEntries(Object.entries(global).filter(([k]) => !WHATSAPP_ONLY.includes(k) && k !== "instagram" && k !== "contacts"));
  const view = mergeDeep(base, global.instagram ?? {});
  return { ...view, platformName: "Instagram", ownerNumber: "", contacts: (view.contacts ?? []).map(toCore) };
}

/** Patch sobre la vista → patch para `updateConfig` (todo va a `instagram`). */
export function instagramPatch(patch = {}) {
  const own = Object.fromEntries(Object.entries(patch).filter(([k]) => !WHATSAPP_ONLY.includes(k) && !SHARED_ONLY.includes(k) && !DERIVED.includes(k)));
  if (own.contacts) own.contacts = own.contacts.map(fromCore);
  return { instagram: own };
}

/** Vista para el panel: sin token ni app secret reales. */
export const publicInstagramConfig = (view) => ({
  ...view,
  accessToken: maskApiKey(view.accessToken),
  appSecret: maskApiKey(view.appSecret),
});

/** Si el panel reenvía un secreto enmascarado, se descarta para no pisar el real. */
export function withoutMaskedSecrets(patch = {}) {
  const out = { ...patch };
  for (const k of SECRETS) if (typeof out[k] === "string" && out[k].startsWith(MASK)) delete out[k];
  return out;
}
