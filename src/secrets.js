// Cifrado de secretos en reposo (API key del modelo, token y app secret de Instagram): se guardan cifrados
// con AES-256-GCM en el servicio de persistencia, así quien lea la base de datos no los obtiene.
// La clave sale de DATA_ENCRYPTION_KEY (32 bytes en base64 o hex: `openssl rand -base64 32`).
import crypto from "node:crypto";

const PREFIX = "enc:v1:";

export function parseKey(raw) {
  if (!raw) return null;
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("DATA_ENCRYPTION_KEY tiene que ser de 32 bytes (openssl rand -base64 32)");
  return key;
}

/** @param {Buffer|null} key  Sin clave, no cifra (y avisa una vez quien lo cree). */
export function createCipher(key) {
  return {
    enabled: !!key,
    encrypt(text) {
      if (!key || !text || String(text).startsWith(PREFIX)) return text;
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv("aes-256-gcm", key, iv);
      const data = Buffer.concat([c.update(String(text), "utf8"), c.final()]);
      return PREFIX + Buffer.concat([iv, c.getAuthTag(), data]).toString("base64");
    },
    decrypt(value) {
      if (!value || !String(value).startsWith(PREFIX)) return value;
      if (!key) throw new Error("Hay secretos cifrados y falta DATA_ENCRYPTION_KEY");
      const raw = Buffer.from(String(value).slice(PREFIX.length), "base64");
      const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
    },
  };
}

// Rutas de los secretos dentro de la config.
export const SECRET_PATHS = [["provider", "apiKey"], ["instagram", "accessToken"], ["instagram", "appSecret"]];

/** Copia de la config con los secretos transformados por `fn` (cifrar o descifrar). */
export function mapSecrets(cfg, fn) {
  if (!cfg) return cfg;
  const out = { ...cfg };
  for (const [section, field] of SECRET_PATHS) {
    if (out[section]?.[field]) out[section] = { ...out[section], [field]: fn(out[section][field]) };
  }
  return out;
}
