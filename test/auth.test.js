import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import {
  hashPassword, verifyPassword, can, requiredPermission,
  createUserStore, createSessionStore, createThrottle, AuthError,
} from "../src/auth.js";
import { createAuth, CSRF_HEADER, CSRF_VALUE } from "../src/routes/auth.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "auth-"));
const PW = "una-clave-larga";

test("hashPassword/verifyPassword: acepta la correcta y rechaza otras o hashes rotos", async () => {
  const h = await hashPassword(PW);
  assert.match(h, /^scrypt\$/);
  assert.notEqual(h, await hashPassword(PW)); // sal aleatoria
  assert.equal(await verifyPassword(PW, h), true);
  assert.equal(await verifyPassword("otra-clave-larga", h), false);
  assert.equal(await verifyPassword(PW, "basura"), false);
  assert.equal(await verifyPassword(PW, undefined), false);
});

test("permisos: lector solo lee, operador opera, solo admin toca modelo, usuarios y sesión de WhatsApp", () => {
  assert.equal(requiredPermission("GET", "/state"), "read");
  assert.equal(requiredPermission("PUT", "/config", { dryRun: false }), "operate");
  assert.equal(requiredPermission("PUT", "/config", { provider: { baseUrl: "x" } }), "admin");
  for (const p of ["/users", "/users/ana", "/llm/models", "/logout", "/reconnect"]) assert.equal(requiredPermission("POST", p), "admin");
  assert.equal(requiredPermission("GET", "/users"), "admin");
  assert.equal(requiredPermission("POST", "/llmx"), "operate"); // prefijo exacto, no por coincidencia parcial
  assert.ok(can("lector", "read") && !can("lector", "operate"));
  assert.ok(can("operador", "operate") && !can("operador", "admin"));
  assert.ok(can("admin", "admin"));
  assert.equal(can(undefined, "read"), false);
  assert.equal(can("hacker", "read"), false);
});

test("users: crea, valida, no guarda la contraseña en claro y protege al último admin", async () => {
  const file = path.join(tmp(), "users.json");
  const users = createUserStore(file);
  await users.create({ username: "Ana", password: PW, role: "admin" });
  assert.deepEqual(users.get("ana").role, "admin");
  assert.ok(!fs.readFileSync(file, "utf8").includes(PW));
  assert.equal(fs.statSync(file).mode & 0o077, 0); // solo el dueño puede leerlo

  await assert.rejects(users.create({ username: "ana", password: PW }), /Ya existe/);
  await assert.rejects(users.create({ username: "../x", password: PW }), /Usuario inválido/);
  await assert.rejects(users.create({ username: "beto", password: "corta" }), /al menos/);
  await assert.rejects(users.create({ username: "beto", password: PW, role: "root" }), /Rol inválido/);

  await assert.rejects(users.update("ana", { role: "lector" }), /al menos un admin/);
  assert.throws(() => users.remove("ana"), /al menos un admin/);

  await users.create({ username: "beto", password: PW, role: "admin" });
  await users.update("ana", { role: "lector" });
  assert.equal(users.get("ana").role, "lector");
  assert.equal((await users.authenticate("ana", PW)).username, "ana");
  assert.equal(await users.authenticate("ana", "incorrecta-123"), null);
  assert.equal(await users.authenticate("nadie", PW), null);
  assert.ok(users.list().every((u) => !("passwordHash" in u)));
});

test("users: relee el archivo si lo cambió otro proceso (script npm run user)", async () => {
  const file = path.join(tmp(), "users.json");
  const server = createUserStore(file);
  assert.equal(server.count(), 0);
  await createUserStore(file).create({ username: "ana", password: PW, role: "admin" });
  assert.equal(server.count(), 1);
});

test("sesiones: tokens opacos, vencen, se revocan y en disco solo queda el hash", () => {
  let t = 1000;
  const file = path.join(tmp(), "sessions.json");
  const s = createSessionStore(file, { now: () => t, ttlMs: 100 });
  const a = s.create("ana"), b = s.create("ana"), c = s.create("beto");
  assert.equal(s.get(a).username, "ana");
  assert.equal(s.get("inventado"), null);
  assert.ok(!fs.readFileSync(file, "utf8").includes(a));

  s.revokeUser("ana", b);
  assert.equal(s.get(a), null);
  assert.ok(s.get(b));
  s.revoke(b);
  assert.equal(s.get(b), null);

  t += 100;
  assert.equal(s.get(c), null); // vencida
});

test("sesiones: un cierre hecho por otro proceso se ve en el servidor", () => {
  const file = path.join(tmp(), "sessions.json");
  const server = createSessionStore(file);
  const token = server.create("ana");
  createSessionStore(file).revokeUser("ana");
  assert.equal(server.get(token), null);
});

test("throttle: bloquea tras N fallos y se libera al pasar la ventana", () => {
  let t = 0;
  const th = createThrottle({ max: 2, windowMs: 1000, now: () => t });
  th.fail("k"); assert.equal(th.retryAfter("k"), 0);
  th.fail("k"); assert.equal(th.retryAfter("k"), 1);
  t = 1001; assert.equal(th.retryAfter("k"), 0);
  th.fail("k"); th.reset("k"); assert.equal(th.retryAfter("k"), 0);
});

// ── Flujo HTTP completo, con el mismo wiring que server.js ───────────────────────────────────────────
async function withServer(fn) {
  const dir = tmp();
  const users = createUserStore(path.join(dir, "users.json"));
  await users.create({ username: "admin", password: PW, role: "admin" });
  await users.create({ username: "lector", password: PW, role: "lector" });
  const auth = createAuth({ users, sessions: createSessionStore(path.join(dir, "sessions.json")), ipThrottle: createThrottle({ max: 10 }), userThrottle: createThrottle({ max: 3 }) });
  const app = express();
  app.use(express.json());
  app.use("/api", auth.csrf);
  app.use("/api/auth", auth.authRouter);
  app.use("/api", auth.authenticate, auth.authorize);
  app.use("/api/users", auth.usersRouter);
  app.get("/api/state", (req, res) => res.json({ user: req.user.username }));
  app.put("/api/config", (req, res) => res.json({ ok: true }));
  app.post("/api/logout", (req, res) => res.json({ ok: true }));
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}/api`;
  const call = async (method, p, { body, cookie, csrf = true } = {}) => {
    const headers = { ...(body && { "Content-Type": "application/json" }), ...(csrf && { [CSRF_HEADER]: CSRF_VALUE }), ...(cookie && { Cookie: cookie }) };
    const r = await fetch(base + p, { method, headers, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null), cookie: r.headers.get("set-cookie")?.split(";")[0] };
  };
  const login = async (username) => (await call("POST", "/auth/login", { body: { username, password: PW } })).cookie;
  try { await fn({ call, login, users }); } finally { await new Promise((r) => srv.close(r)); }
}

test("HTTP: sin sesión todo /api devuelve 401, con sesión funciona", async () => {
  await withServer(async ({ call, login }) => {
    assert.equal((await call("GET", "/state")).status, 401);
    assert.equal((await call("GET", "/auth/me")).status, 401);
    assert.equal((await call("GET", "/state", { cookie: "sid=inventado" })).status, 401);
    const cookie = await login("admin");
    assert.match(cookie, /^sid=/);
    assert.deepEqual((await call("GET", "/state", { cookie })).body, { user: "admin" });
    assert.equal((await call("GET", "/auth/me", { cookie })).body.role, "admin");
  });
});

test("HTTP: la cookie es HttpOnly y SameSite=Strict", async () => {
  const dir = tmp();
  const users = createUserStore(path.join(dir, "u.json"));
  await users.create({ username: "ana", password: PW, role: "admin" });
  const { authRouter } = createAuth({ users, sessions: createSessionStore(path.join(dir, "s.json")), ipThrottle: createThrottle(), userThrottle: createThrottle() });
  const app = express(); app.use(express.json()); app.use("/auth", authRouter);
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  try {
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: "ana", password: PW }) });
    const c = r.headers.get("set-cookie");
    assert.match(c, /HttpOnly/);
    assert.match(c, /SameSite=Strict/);
  } finally { await new Promise((r) => srv.close(r)); }
});

test("HTTP: login incorrecto da 401 y después de varios intentos 429", async () => {
  await withServer(async ({ call }) => {
    const bad = () => call("POST", "/auth/login", { body: { username: "admin", password: "incorrecta-123" } });
    assert.equal((await bad()).status, 401);
    assert.equal((await call("POST", "/auth/login", { body: { username: "nadie", password: PW } })).status, 401);
    await bad(); await bad();
    const r = await call("POST", "/auth/login", { body: { username: "admin", password: PW } });
    assert.equal(r.status, 429); // bloqueado aunque ahora la clave sea correcta
  });
});

test("HTTP: sin el header del panel, los pedidos que modifican se rechazan (CSRF)", async () => {
  await withServer(async ({ call, login }) => {
    const cookie = await login("admin");
    assert.equal((await call("POST", "/logout", { cookie, csrf: false })).status, 403);
    assert.equal((await call("POST", "/auth/login", { body: { username: "admin", password: PW }, csrf: false })).status, 403);
    assert.equal((await call("POST", "/logout", { cookie })).status, 200);
  });
});

test("HTTP: el lector no puede modificar ni administrar; el admin sí", async () => {
  await withServer(async ({ call, login }) => {
    const lector = await login("lector");
    assert.equal((await call("GET", "/state", { cookie: lector })).status, 200);
    assert.equal((await call("PUT", "/config", { cookie: lector, body: { dryRun: false } })).status, 403);
    assert.equal((await call("GET", "/users", { cookie: lector })).status, 403);
    assert.equal((await call("POST", "/logout", { cookie: lector })).status, 403);

    const admin = await login("admin");
    assert.equal((await call("PUT", "/config", { cookie: admin, body: { provider: { model: "x" } } })).status, 200);
    assert.equal((await call("GET", "/users", { cookie: admin })).body.users.length, 2);
  });
});

test("HTTP: administrar usuarios; borrar o cambiar la clave cierra sus sesiones; un cambio de rol aplica ya", async () => {
  await withServer(async ({ call, login }) => {
    const admin = await login("admin");
    const created = await call("POST", "/users", { cookie: admin, body: { username: "oper", password: PW, role: "operador" } });
    assert.equal(created.status, 200);
    assert.equal(created.body.passwordHash, undefined);

    const oper = await login("oper");
    assert.equal((await call("PUT", "/config", { cookie: oper, body: { dryRun: false } })).status, 200);
    await call("PATCH", "/users/oper", { cookie: admin, body: { role: "lector" } });
    assert.equal((await call("PUT", "/config", { cookie: oper, body: { dryRun: false } })).status, 403);

    await call("PATCH", "/users/oper", { cookie: admin, body: { password: "otra-clave-larga" } });
    assert.equal((await call("GET", "/state", { cookie: oper })).status, 401);

    const lector = await login("lector");
    assert.equal((await call("DELETE", "/users/lector", { cookie: admin })).status, 200);
    assert.equal((await call("GET", "/state", { cookie: lector })).status, 401);

    assert.equal((await call("DELETE", "/users/admin", { cookie: admin })).status, 400); // no a sí mismo
  });
});

test("HTTP: cambiar la propia contraseña pide la actual y cierra las otras sesiones", async () => {
  await withServer(async ({ call, login }) => {
    const a1 = await login("admin"), a2 = await login("admin");
    assert.equal((await call("PUT", "/auth/password", { cookie: a1, body: { current: "mal-mal-mal", next: "nueva-clave-larga" } })).status, 400);
    assert.equal((await call("PUT", "/auth/password", { cookie: a1, body: { current: PW, next: "nueva-clave-larga" } })).status, 200);
    assert.equal((await call("GET", "/state", { cookie: a1 })).status, 200);
    assert.equal((await call("GET", "/state", { cookie: a2 })).status, 401);
  });
});

test("HTTP: cerrar sesión invalida la cookie", async () => {
  await withServer(async ({ call, login }) => {
    const cookie = await login("admin");
    await call("POST", "/auth/logout", { cookie });
    assert.equal((await call("GET", "/state", { cookie })).status, 401);
  });
});

test("AuthError lleva el status HTTP", () => {
  assert.equal(new AuthError("x", 404).status, 404);
  assert.equal(new AuthError("x").status, 400);
});

test("Instagram: la conexión (token, app secret) y reconectar son solo de admin; lo demás, operador", () => {
  assert.equal(requiredPermission("PUT", "/instagram/config", { accessToken: "x" }), "admin");
  assert.equal(requiredPermission("PUT", "/instagram/config", { appSecret: "x" }), "admin");
  assert.equal(requiredPermission("POST", "/instagram/reconnect", {}), "admin");
  assert.equal(requiredPermission("PUT", "/instagram/config", { dryRun: false }), "operate");
  assert.equal(requiredPermission("POST", "/instagram/unknown/1/accept", {}), "operate");
  assert.equal(requiredPermission("GET", "/instagram/unknown", undefined), "read");
});
