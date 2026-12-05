// API HTTP del servicio de persistencia. Stateless: todo lo que sabe está en el repositorio (PostgreSQL).
// Solo la usa el servidor del bot, autenticado con `Authorization: Bearer <STORE_API_TOKEN>`.
// La lógica de negocio (validar contraseñas, firmar JWT, reglas de roles) vive en el bot: acá solo se guarda.
import crypto from "node:crypto";
import express, { Router } from "express";
import { StoreError, notFound } from "./errors.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME_RE = /^[\x21-\x7e]{1,300}$/; // namespaces y claves de documentos (ASCII visible; viajan codificados en la URL)
const HASH_RE = /^[0-9a-f]{64}$/;      // sha256 hex de un refresh token
const ROLES = ["admin", "user"];

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function check(cond, message) { if (!cond) throw new StoreError(message); }
const userId = (req) => { if (!UUID_RE.test(req.params.id)) throw notFound("El usuario"); return req.params.id; };
const docName = (v, what) => { check(NAME_RE.test(String(v ?? "")), `${what} inválido`); return v; };
const optString = (v, what) => { check(v === undefined || typeof v === "string", `${what} inválido`); return v; };

/**
 * @param {{ repo: ReturnType<import("./repo-memory.js").createMemoryRepo>, apiToken: string, bodyLimit?: string }} opts
 */
export function createApp({ repo, apiToken, bodyLimit = "25mb" }) {
  if (!apiToken || apiToken.length < 24) throw new Error("STORE_API_TOKEN tiene que tener al menos 24 caracteres");
  const app = express();
  app.disable("x-powered-by");

  app.get("/health", (_, res) => res.json({ ok: true }));
  app.use((req, res, next) => {
    const [scheme, token] = (req.get("authorization") ?? "").split(" ");
    if (scheme === "Bearer" && token && safeEqual(token, apiToken)) return next();
    res.status(401).json({ error: "No autorizado" });
  });
  app.use(express.json({ limit: bodyLimit }));

  const h = (fn) => async (req, res) => {
    try {
      const out = await fn(req, res);
      if (out === undefined) res.status(204).end(); else res.json(out);
    } catch (e) {
      if (!(e instanceof StoreError)) console.error(e);
      res.status(e instanceof StoreError ? e.status : 500).json({ error: e instanceof StoreError ? e.message : "Error interno" });
    }
  };

  // ── Usuarios ──
  const users = Router();
  users.get("/", h(async () => ({ users: await repo.listUsers() })));
  users.post("/", h(async (req) => {
    const { username, email, passwordHash, role } = req.body ?? {};
    for (const [v, n] of [[username, "Usuario"], [email, "Email"], [passwordHash, "Hash"]]) check(typeof v === "string" && v.length > 0 && v.length <= 500, `${n} inválido`);
    check(role === undefined || ROLES.includes(role), "Rol inválido");
    return repo.createUser({ username, email, passwordHash, role });
  }));
  users.get("/by-login/:login", h(async (req) => (await repo.findUserByLogin(req.params.login)) ?? Promise.reject(notFound("El usuario"))));
  users.get("/:id", h(async (req) => (await repo.getUser(userId(req))) ?? Promise.reject(notFound("El usuario"))));
  users.patch("/:id", h(async (req) => {
    const { email, passwordHash, role } = req.body ?? {};
    optString(email, "Email"); optString(passwordHash, "Hash");
    check(role === undefined || ROLES.includes(role), "Rol inválido");
    return (await repo.updateUser(userId(req), { email, passwordHash, role })) ?? Promise.reject(notFound("El usuario"));
  }));
  users.delete("/:id", h(async (req) => { if (!(await repo.deleteUser(userId(req)))) throw notFound("El usuario"); }));
  users.delete("/:id/refresh-tokens", h(async (req) => { await repo.deleteUserRefreshTokens(userId(req)); }));

  // ── Documentos del usuario ──
  users.get("/:id/documents", h(async (req) => {
    const ns = req.query.namespace === undefined ? undefined : docName(req.query.namespace, "Namespace");
    return { documents: await repo.listDocuments(userId(req), ns) };
  }));
  users.put("/:id/documents/:ns/:key", h(async (req) => {
    check(req.body && "value" in req.body, "Falta value");
    const ok = await repo.putDocument(userId(req), docName(req.params.ns, "Namespace"), docName(req.params.key, "Clave"), req.body.value);
    if (!ok) throw notFound("El usuario");
  }));
  // Escritura en lote (migraciones, sesión de WhatsApp con miles de claves): hasta 2000 documentos por pedido.
  users.put("/:id/documents", h(async (req) => {
    const list = req.body?.documents;
    check(Array.isArray(list) && list.length <= 2000, "documents tiene que ser una lista de hasta 2000");
    for (const d of list) { docName(d?.namespace, "Namespace"); docName(d?.key, "Clave"); check(d && "value" in d, "Falta value"); }
    if (!(await repo.putDocuments(userId(req), list.map(({ namespace, key, value }) => ({ namespace, key, value }))))) throw notFound("El usuario");
  }));
  users.delete("/:id/documents/:ns/:key", h(async (req) => { await repo.deleteDocument(userId(req), docName(req.params.ns, "Namespace"), docName(req.params.key, "Clave")); }));
  users.delete("/:id/documents/:ns", h(async (req) => { await repo.deleteNamespace(userId(req), docName(req.params.ns, "Namespace")); }));
  app.use("/users", users);

  // ── Refresh tokens (solo hashes) ──
  const tokens = Router();
  const tokenBody = (b) => {
    check(HASH_RE.test(String(b?.tokenHash ?? "")), "Hash de token inválido");
    check(!Number.isNaN(Date.parse(b?.expiresAt)), "Vencimiento inválido");
    return { tokenHash: b.tokenHash, expiresAt: new Date(b.expiresAt).toISOString(), userAgent: String(b.userAgent ?? "").slice(0, 300) };
  };
  tokens.post("/", h(async (req) => {
    check(UUID_RE.test(String(req.body?.userId ?? "")), "Usuario inválido");
    if (!(await repo.createRefreshToken({ ...tokenBody(req.body), userId: req.body.userId }))) throw notFound("El usuario");
  }));
  tokens.post("/rotate", h(async (req) => {
    check(HASH_RE.test(String(req.body?.oldHash ?? "")), "Hash de token inválido");
    return repo.rotateRefreshToken(req.body.oldHash, tokenBody(req.body));
  }));
  tokens.delete("/:hash", h(async (req) => { check(HASH_RE.test(req.params.hash), "Hash de token inválido"); await repo.deleteRefreshToken(req.params.hash); }));
  app.use("/refresh-tokens", tokens);

  app.use((err, _req, res, _next) => res.status(err.status ?? 400).json({ error: err.type === "entity.too.large" ? "Documento demasiado grande" : "Pedido inválido" }));
  return app;
}
