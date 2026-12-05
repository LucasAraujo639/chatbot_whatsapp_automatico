// JWT HS256 mínimo (sin dependencias): solo lo que usa el panel. Rechaza cualquier `alg` que no sea HS256
// (incluido "none"), compara la firma en tiempo constante y exige `exp`.
import crypto from "node:crypto";

const b64 = (buf) => Buffer.from(buf).toString("base64url");
const HEADER = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
const sign = (data, secret) => crypto.createHmac("sha256", secret).update(data).digest();

/** @param {object} payload  @param {string} secret  @param {{ ttlSec: number, now?: () => number }} opts */
export function signJwt(payload, secret, { ttlSec, now = Date.now }) {
  const iat = Math.floor(now() / 1000);
  const body = b64(JSON.stringify({ ...payload, iat, exp: iat + ttlSec }));
  return `${HEADER}.${body}.${b64(sign(`${HEADER}.${body}`, secret))}`;
}

/** Devuelve el payload si el token es válido y no venció; si no, null. */
export function verifyJwt(token, secret, { now = Date.now } = {}) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  try {
    if (JSON.parse(Buffer.from(header, "base64url")).alg !== "HS256") return null;
    const expected = sign(`${header}.${body}`, secret);
    const given = Buffer.from(sig, "base64url");
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    const payload = JSON.parse(Buffer.from(body, "base64url"));
    if (typeof payload.exp !== "number" || payload.exp * 1000 <= now()) return null;
    return payload;
  } catch { return null; }
}
