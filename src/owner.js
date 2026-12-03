// Nombre del dueño con el que el bot se presenta. Funciones puras (sin config ni disco).
export const DEFAULT_OWNER_NAME = "el dueño de este WhatsApp";
// El de Ajustes, si no el del chat con el que entrenaste, si no uno genérico.
export const ownerNameOf = (cfg, profile = null) => cfg?.ownerName?.trim() || profile?.me?.trim() || DEFAULT_OWNER_NAME;
