// Autenticación y autorización del panel: usuarios con contraseña (scrypt), sesiones y permisos por rol.
// Todo vive en data/ (users.json y sessions.json); el servidor y el script `npm run user` comparten estos stores.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const scrypt = promisify(crypto.scrypt);

export class AuthError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// ── Roles y permisos ─────────────────────────────────────────────────────────────────────────────────
// lector: solo mira. operador: maneja el bot (contactos, bandeja, entrenamiento, ajustes).
// admin: además el modelo y su API key, la sesión de WhatsApp (QR, cerrar sesión) y los usuarios.
export const ROLES = ["admin", "operador", "lector"];
const PERMISSIONS = { admin: ["read", "operate", "admin"], operador: ["read", "operate"], lector: ["read"] };
export const can = (role, permission) => PERMISSIONS[role]?.includes(permission) ?? false;

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const ADMIN_ONLY = ["/users", "/llm", "/logout", "/reconnect", "/instagram/reconnect"]; // rutas relativas a /api
// Datos de conexión de Instagram (token, app secret): como la API key del modelo, solo un admin.
const INSTAGRAM_CONNECTION = ["accessToken", "appSecret", "verifyToken", "accountId", "apiVersion"];
/** Permiso que pide un pedido a la API (`path` relativo a /api). */
export function requiredPermission(method, reqPath, body) {
  if (ADMIN_ONLY.some((p) => reqPath === p || reqPath.startsWith(p + "/"))) return "admin";
  if (reqPath === "/config" && body?.provider !== undefined) return "admin"; // modelo y API key
  if (reqPath === "/instagram/config" && INSTAGRAM_CONNECTION.some((k) => body?.[k] !== undefined)) return "admin";
  return SAFE_METHODS.has(method) ? "read" : "operate";
}
export const isSafeMethod = (method) => SAFE_METHODS.has(method);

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

// ── Archivos JSON con permisos restringidos ──────────────────────────────────────────────────────────
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
function writeJsonPrivate(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// ── Usuarios ─────────────────────────────────────────────────────────────────────────────────────────
const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const normalizeUsername = (u) => String(u ?? "").trim().toLowerCase();
const publicUser = ({ username, role, createdAt }) => ({ username, role, createdAt });

function validatePassword(password) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD) throw new AuthError(`La contraseña tiene que tener al menos ${MIN_PASSWORD} caracteres`);
  if (password.length > 200) throw new AuthError("La contraseña es demasiado larga");
}
function validateRole(role) {
  if (!ROLES.includes(role)) throw new AuthError(`Rol inválido (usá: ${ROLES.join(", ")})`);
}

export function createUserStore(file = "data/users.json") {
  // Se relee si cambió el archivo: el script `npm run user` lo edita con el servidor corriendo.
  let cache = { mtime: -1, users: [] };
  const load = () => {
    let mtime = 0;
    try { mtime = fs.statSync(file).mtimeMs; } catch {}
    if (mtime !== cache.mtime) cache = { mtime, users: readJson(file, { users: [] }).users ?? [] };
    return cache.users;
  };
  const save = (users) => { writeJsonPrivate(file, { users }); cache = { mtime: -1, users }; };
  const find = (username) => load().find((u) => u.username === normalizeUsername(username));
  const admins = () => load().filter((u) => u.role === "admin").length;

  return {
    count: () => load().length,
    list: () => load().map(publicUser),
    get: (username) => { const u = find(username); return u ? publicUser(u) : null; },
    async create({ username, password, role = "lector" }) {
      const name = normalizeUsername(username);
      if (!USERNAME_RE.test(name)) throw new AuthError("Usuario inválido: de 3 a 32 caracteres, solo letras minúsculas, números, punto, guion y guion bajo");
      if (find(name)) throw new AuthError("Ya existe un usuario con ese nombre", 409);
      validateRole(role);
      validatePassword(password);
      const user = { username: name, role, passwordHash: await hashPassword(password), createdAt: new Date().toISOString() };
      save([...load(), user]);
      return publicUser(user);
    },
    async update(username, { role, password } = {}) {
      const user = find(username);
      if (!user) throw new AuthError("No existe ese usuario", 404);
      const next = { ...user };
      if (role !== undefined) {
        validateRole(role);
        if (user.role === "admin" && role !== "admin" && admins() === 1) throw new AuthError("Tiene que quedar al menos un admin");
        next.role = role;
      }
      if (password !== undefined) { validatePassword(password); next.passwordHash = await hashPassword(password); }
      save(load().map((u) => (u.username === user.username ? next : u)));
      return publicUser(next);
    },
    remove(username) {
      const user = find(username);
      if (!user) throw new AuthError("No existe ese usuario", 404);
      if (user.role === "admin" && admins() === 1) throw new AuthError("Tiene que quedar al menos un admin");
      save(load().filter((u) => u.username !== user.username));
    },
    /** Devuelve el usuario si la contraseña es correcta, o null. Tarda lo mismo exista o no el usuario. */
    async authenticate(username, password) {
      const user = find(username);
      const ok = await verifyPassword(password, user?.passwordHash ?? (await getDummyHash()));
      return ok && user ? publicUser(user) : null;
    },
  };
}

// ── Sesiones ─────────────────────────────────────────────────────────────────────────────────────────
// En disco solo se guarda el hash del token: quien lea sessions.json no puede usar las sesiones.
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const tokenId = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

export function createSessionStore(file = "data/sessions.json", { now = Date.now, ttlMs = SESSION_TTL_MS } = {}) {
  // Se relee si otro proceso cambió el archivo (el script `npm run user` cierra sesiones).
  let cache = { mtime: -1, sessions: {} };
  const mtimeOf = () => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
  const load = () => {
    const mtime = mtimeOf();
    if (mtime !== cache.mtime) cache = { mtime, sessions: readJson(file, {}) };
    return cache.sessions;
  };
  const persist = () => { writeJsonPrivate(file, cache.sessions); cache.mtime = mtimeOf(); };
  const prune = () => {
    const sessions = load();
    let changed = false;
    for (const [id, s] of Object.entries(sessions)) if (s.expiresAt <= now()) { delete sessions[id]; changed = true; }
    return changed;
  };
  if (prune()) persist();

  return {
    ttlMs,
    create(username) {
      const token = crypto.randomBytes(32).toString("base64url");
      prune();
      load()[tokenId(token)] = { username, createdAt: now(), expiresAt: now() + ttlMs };
      persist();
      return token;
    },
    get(token) {
      if (!token) return null;
      const sessions = load();
      const s = sessions[tokenId(token)];
      if (!s) return null;
      if (s.expiresAt <= now()) { delete sessions[tokenId(token)]; persist(); return null; }
      return s;
    },
    revoke(token) {
      const sessions = load();
      if (token && sessions[tokenId(token)]) { delete sessions[tokenId(token)]; persist(); }
    },
    /** Cierra todas las sesiones de un usuario (menos `exceptToken`, si viene). */
    revokeUser(username, exceptToken) {
      const sessions = load();
      const keep = exceptToken ? tokenId(exceptToken) : null;
      for (const [id, s] of Object.entries(sessions)) if (s.username === username && id !== keep) delete sessions[id];
      persist();
    },
  };
}

// ── Límite de intentos de login ──────────────────────────────────────────────────────────────────────
export function createThrottle({ max = 5, windowMs = 15 * 60 * 1000, now = Date.now } = {}) {
  const fails = new Map(); // key → timestamps de fallos dentro de la ventana
  const recent = (key) => (fails.get(key) ?? []).filter((t) => t > now() - windowMs);
  return {
    /** Segundos a esperar si la clave está bloqueada, o 0. */
    retryAfter(key) {
      const list = recent(key);
      fails.set(key, list);
      return list.length >= max ? Math.ceil((list[0] + windowMs - now()) / 1000) : 0;
    },
    fail(key) { fails.set(key, [...recent(key), now()]); },
    reset(key) { fails.delete(key); },
  };
}
