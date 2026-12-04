// Cuentas y sesiones del panel. Las cuentas viven en el servicio de persistencia (src/adapters/store-client.js);
// acá están las reglas: validaciones, contraseñas (scrypt), JWT de acceso y refresh tokens rotativos.
//
// Sesión = access token JWT (15 min, se verifica sin consultar a nadie: stateless) + refresh token opaco
// (30 días) del que el store guarda solo el hash. Cada refresh rota el token; si llega uno ya rotado (robado
// y usado por otro) se cierran todas las sesiones del usuario.
import crypto from "node:crypto";
import { promisify } from "node:util";
import { signJwt, verifyJwt } from "./jwt.js";

const scrypt = promisify(crypto.scrypt);

export class AuthError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// ── Roles ────────────────────────────────────────────────────────────────────────────────────────────
// Cada cuenta es dueña de su bot y puede hacer todo sobre lo suyo. `admin` es además admin de la plataforma:
// ve y administra las demás cuentas (/api/users). La primera cuenta que se registra es admin.
export const ROLES = ["admin", "user"];
export const isAdmin = (user) => user?.role === "admin";

// ── Contraseñas ──────────────────────────────────────────────────────────────────────────────────────
export const MIN_PASSWORD = 10;
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1 };
const KEYLEN = 64;

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(String(password), salt, KEYLEN, SCRYPT_OPTS);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const [alg, salt, hash] = String(stored ?? "").split("$");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await scrypt(String(password), Buffer.from(salt, "base64"), expected.length, SCRYPT_OPTS);
  return crypto.timingSafeEqual(actual, expected);
}

// Hash de una contraseña que nadie tiene: si el usuario no existe se verifica igual contra este, para que
// el tiempo de respuesta no revele qué usuarios existen.
let dummyHash;
const getDummyHash = async () => (dummyHash ??= await hashPassword(crypto.randomBytes(16).toString("hex")));

// ── Validaciones ─────────────────────────────────────────────────────────────────────────────────────
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
export const normalizeLogin = (u) => String(u ?? "").trim().toLowerCase();

function validateUsername(name) {
  if (!USERNAME_RE.test(name)) throw new AuthError("Usuario inválido: de 3 a 32 caracteres, solo letras minúsculas, números, punto, guion y guion bajo");
}
function validateEmail(email) {
  if (!EMAIL_RE.test(email) || email.length > 254) throw new AuthError("Email inválido");
}
function validatePassword(password) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD) throw new AuthError(`La contraseña tiene que tener al menos ${MIN_PASSWORD} caracteres`);
  if (password.length > 200) throw new AuthError("La contraseña es demasiado larga");
}
function validateRole(role) {
  if (!ROLES.includes(role)) throw new AuthError(`Rol inválido (usá: ${ROLES.join(", ")})`);
}

const publicUser = (u) => u && { id: u.id, username: u.username, email: u.email, role: u.role, createdAt: u.createdAt };
// Errores del store (409 duplicado, 404) con el mensaje que ya trae, como AuthError.
const asAuthError = (e) => { throw e?.status && e.status < 500 ? new AuthError(e.message, e.status) : e; };

// ── Cuentas ──────────────────────────────────────────────────────────────────────────────────────────
/** @param {ReturnType<import("./adapters/store-client.js").createStoreClient>} client */
export function createAccounts(client) {
  const mustGet = async (id) => {
    const u = await client.getUser(id);
    if (!u) throw new AuthError("No existe ese usuario", 404);
    return u;
  };
  const adminCount = async () => (await client.listUsers()).filter(isAdmin).length;

  return {
    get: async (id) => publicUser(await client.getUser(id)),
    list: async () => (await client.listUsers()).map(publicUser),
    count: async () => (await client.listUsers()).length,
    /** Registro abierto. Sin `role`, la primera cuenta es admin y las demás user (lo decide el store). */
    async register({ username, email, password, role } = {}) {
      const name = normalizeLogin(username), mail = normalizeLogin(email);
      validateUsername(name);
      validateEmail(mail);
      validatePassword(password);
      if (role !== undefined) validateRole(role);
      const user = await client.createUser({ username: name, email: mail, passwordHash: await hashPassword(password), role }).catch(asAuthError);
      return publicUser(user);
    },
    /** Usuario si la contraseña es correcta (login por usuario o email), o null. Tarda lo mismo exista o no. */
    async authenticate(login, password) {
      const user = login ? await client.findUserByLogin(normalizeLogin(login)) : null;
      const ok = await verifyPassword(password, user?.passwordHash ?? (await getDummyHash()));
      return ok && user ? publicUser(user) : null;
    },
    async findByLogin(login) { return publicUser(await client.findUserByLogin(normalizeLogin(login))); },
    async setPassword(id, password) {
      validatePassword(password);
      await mustGet(id);
      return publicUser(await client.updateUser(id, { passwordHash: await hashPassword(password) }).catch(asAuthError));
    },
    async setRole(id, role) {
      validateRole(role);
      const user = await mustGet(id);
      if (isAdmin(user) && role !== "admin" && (await adminCount()) === 1) throw new AuthError("Tiene que quedar al menos un admin");
      return publicUser(await client.updateUser(id, { role }).catch(asAuthError));
    },
    async remove(id) {
      const user = await mustGet(id);
      if (isAdmin(user) && (await adminCount()) === 1) throw new AuthError("Tiene que quedar al menos un admin");
      await client.deleteUser(id);
      return publicUser(user);
    },
  };
}

// ── Sesiones (JWT + refresh) ─────────────────────────────────────────────────────────────────────────
export const ACCESS_TTL_SEC = 15 * 60;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const tokenHash = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

/**
 * @param {{ client: object, secret: string, now?: () => number, accessTtlSec?: number, refreshTtlMs?: number }} opts
 */
export function createTokens({ client, secret, now = Date.now, accessTtlSec = ACCESS_TTL_SEC, refreshTtlMs = REFRESH_TTL_MS }) {
  if (!secret || secret.length < 32) throw new Error("JWT_SECRET tiene que tener al menos 32 caracteres (openssl rand -base64 48)");
  // Cuentas borradas o con sesiones cerradas a la fuerza: su access token (stateless) sigue siendo válido
  // hasta 15 min, así que este proceso los rechaza hasta que venzan.
  const cutoff = new Map(); // userId → ms: tokens emitidos antes de esto no valen

  // Momento de emisión estrictamente creciente en este proceso: un token emitido justo después de cerrar
  // las sesiones (mismo milisegundo) no queda del lado equivocado del corte.
  let lastT = 0;
  const stamp = () => (lastT = Math.max(now(), lastT + 1));
  const revokedJti = new Map(); // jti → exp (seg): access tokens de sesiones cerradas, hasta que venzan
  const access = (user) => signJwt({ sub: user.id, username: user.username, role: user.role, t: stamp(), jti: crypto.randomBytes(12).toString("base64url") }, secret, { ttlSec: accessTtlSec, now });
  const newRefresh = () => {
    const token = crypto.randomBytes(32).toString("base64url");
    return { token, hash: tokenHash(token), expiresAt: new Date(now() + refreshTtlMs).toISOString() };
  };

  return {
    accessTtlSec,
    refreshTtlMs,
    /** Sesión nueva (login o registro). */
    async issue(user, userAgent = "") {
      const r = newRefresh();
      await client.createRefreshToken({ tokenHash: r.hash, userId: user.id, expiresAt: r.expiresAt, userAgent });
      return { accessToken: access(user), refreshToken: r.token };
    },
    /** Claims del access token ({ sub, username, role, exp }) o null. */
    verifyAccess(token) {
      const claims = verifyJwt(token, secret, { now });
      if (!claims) return null;
      const cut = cutoff.get(claims.sub);
      if (cut && !(claims.t > cut)) return null;
      return revokedJti.has(claims.jti) ? null : claims;
    },
    /** Invalida un access token puntual (cerrar sesión) hasta que venza. */
    revokeAccess(token) {
      const claims = verifyJwt(token, secret, { now });
      if (!claims) return;
      for (const [jti, exp] of revokedJti) if (exp * 1000 <= now()) revokedJti.delete(jti);
      revokedJti.set(claims.jti, claims.exp);
    },
    /** Rota el refresh token: { user, accessToken, refreshToken } o null si no vale (y si fue reusado, cierra todo). */
    async refresh(refreshToken, userAgent = "") {
      if (!refreshToken) return null;
      const r = newRefresh();
      const out = await client.rotateRefreshToken(tokenHash(refreshToken), { tokenHash: r.hash, expiresAt: r.expiresAt, userAgent });
      if (out.status === "reused") { await this.revokeUser(out.userId); return null; }
      if (out.status !== "ok") return null;
      const user = await client.getUser(out.userId);
      if (!user) return null;
      return { user: publicUser(user), accessToken: access(user), refreshToken: r.token };
    },
    revoke: (refreshToken) => (refreshToken ? client.deleteRefreshToken(tokenHash(refreshToken)) : undefined),
    /** Cierra todas las sesiones del usuario (también los access tokens ya emitidos, en este proceso). */
    async revokeUser(userId) {
      for (const [id, t] of cutoff) if (t < now() - accessTtlSec * 1000) cutoff.delete(id); // ya vencieron todos
      cutoff.set(userId, stamp());
      await client.deleteUserRefreshTokens(userId);
    },
  };
}

// ── Límite de intentos ───────────────────────────────────────────────────────────────────────────────
export function createThrottle({ max = 5, windowMs = 15 * 60 * 1000, now = Date.now } = {}) {
  const fails = new Map(); // key → timestamps de fallos dentro de la ventana
  const recent = (key) => (fails.get(key) ?? []).filter((t) => t > now() - windowMs);
  return {
    /** Segundos a esperar si la clave está bloqueada, o 0. */
    retryAfter(key) {
      const list = recent(key);
      if (list.length) fails.set(key, list); else fails.delete(key);
      return list.length >= max ? Math.ceil((list[0] + windowMs - now()) / 1000) : 0;
    },
    fail(key) { fails.set(key, [...recent(key), now()]); },
    reset(key) { fails.delete(key); },
  };
}
