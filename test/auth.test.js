import test from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword, createAccounts, createTokens, createThrottle, AuthError, tokenHash } from "../src/auth.js";
import { signJwt, verifyJwt } from "../src/jwt.js";
import { CSRF_HEADER, CSRF_VALUE } from "../src/routes/auth.js";
import { createApp } from "../src/app.js";
import { createTenantManager } from "../src/tenants.js";
// El repo en memoria del servicio de persistencia tiene la misma interfaz que el cliente HTTP (store-client.js).
import { createMemoryRepo } from "../services/store/src/repo-memory.js";

const PW = "una-clave-larga";
const SECRET = "s".repeat(40);

test("hashPassword/verifyPassword: acepta la correcta y rechaza otras o hashes rotos", async () => {
  const h = await hashPassword(PW);
  assert.match(h, /^scrypt\$/);
  assert.notEqual(h, await hashPassword(PW)); // sal aleatoria
  assert.equal(await verifyPassword(PW, h), true);
  assert.equal(await verifyPassword("otra-clave-larga", h), false);
  assert.equal(await verifyPassword(PW, "basura"), false);
  assert.equal(await verifyPassword(PW, undefined), false);
});

test("JWT: firma, vence y rechaza manipulaciones, otra clave y alg none", () => {
  let t = 1_000_000;
  const now = () => t;
  const tok = signJwt({ sub: "u1", role: "user" }, SECRET, { ttlSec: 60, now });
  assert.equal(verifyJwt(tok, SECRET, { now }).sub, "u1");
  assert.equal(verifyJwt(tok, "otra".repeat(10), { now }), null);

  const [h, body, sig] = tok.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url")), role: "admin" })).toString("base64url");
  assert.equal(verifyJwt(`${h}.${forged}.${sig}`, SECRET, { now }), null);
  const none = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  assert.equal(verifyJwt(`${none}.${body}.`, SECRET, { now }), null);
  assert.equal(verifyJwt("basura", SECRET, { now }), null);

  t += 60_000;
  assert.equal(verifyJwt(tok, SECRET, { now }), null); // vencido
});

test("cuentas: registro con validaciones, la primera es admin, login por usuario o email", async () => {
  const repo = createMemoryRepo();
  const accounts = createAccounts(repo);
  const ana = await accounts.register({ username: "Ana", email: "Ana@Mail.com", password: PW });
  assert.deepEqual([ana.username, ana.email, ana.role], ["ana", "ana@mail.com", "admin"]);
  assert.equal(ana.passwordHash, undefined);
  assert.ok(!(await repo.getUser(ana.id)).passwordHash.includes(PW));
  assert.equal((await accounts.register({ username: "beto", email: "beto@mail.com", password: PW })).role, "user");

  await assert.rejects(accounts.register({ username: "ana", email: "x@mail.com", password: PW }), (e) => e instanceof AuthError && e.status === 409);
  await assert.rejects(accounts.register({ username: "otra", email: "ana@mail.com", password: PW }), /email/);
  await assert.rejects(accounts.register({ username: "../x", email: "x@mail.com", password: PW }), /Usuario inválido/);
  await assert.rejects(accounts.register({ username: "carla", email: "no-es-mail", password: PW }), /Email inválido/);
  await assert.rejects(accounts.register({ username: "carla", email: "c@mail.com", password: "corta" }), /al menos/);

  assert.equal((await accounts.authenticate("ana", PW)).id, ana.id);
  assert.equal((await accounts.authenticate("ANA@mail.com", PW)).id, ana.id);
  assert.equal(await accounts.authenticate("ana", "incorrecta-123"), null);
  assert.equal(await accounts.authenticate("nadie", PW), null);
  assert.ok((await accounts.list()).every((u) => !("passwordHash" in u)));
});

test("cuentas: siempre queda al menos un admin", async () => {
  const accounts = createAccounts(createMemoryRepo());
  const ana = await accounts.register({ username: "ana", email: "ana@mail.com", password: PW });
  const beto = await accounts.register({ username: "beto", email: "beto@mail.com", password: PW });
  await assert.rejects(accounts.setRole(ana.id, "user"), /al menos un admin/);
  await assert.rejects(accounts.remove(ana.id), /al menos un admin/);
  await accounts.setRole(beto.id, "admin");
  await accounts.setRole(ana.id, "user");
  assert.equal((await accounts.get(ana.id)).role, "user");
  await assert.rejects(accounts.setRole(beto.id, "root"), /Rol inválido/);
});

test("tokens: el refresh rota, uno ya rotado cierra todas las sesiones, y revokeUser corta los access tokens", async () => {
  const repo = createMemoryRepo();
  const tokens = createTokens({ client: repo, secret: SECRET });
  const user = await repo.createUser({ username: "ana", email: "ana@mail.com", passwordHash: "x" });
  const s1 = await tokens.issue(user);
  assert.equal(tokens.verifyAccess(s1.accessToken).sub, user.id);

  const s2 = await tokens.refresh(s1.refreshToken);
  assert.ok(s2 && s2.refreshToken !== s1.refreshToken);
  const other = await tokens.issue(user); // otra sesión (otro navegador)

  assert.equal(await tokens.refresh(s1.refreshToken), null); // reuso: alguien lo robó
  assert.equal(await tokens.refresh(s2.refreshToken), null); // se cerraron todas
  assert.equal(await tokens.refresh(other.refreshToken), null);
  assert.equal(tokens.verifyAccess(s2.accessToken), null);

  const s3 = await tokens.issue(user); // emitido después: vale
  assert.ok(tokens.verifyAccess(s3.accessToken));
  tokens.revokeAccess(s3.accessToken);
  assert.equal(tokens.verifyAccess(s3.accessToken), null);
  assert.equal(await tokens.refresh("inventado"), null);
  assert.equal(await tokens.refresh(undefined), null);
  assert.match(tokenHash("x"), /^[0-9a-f]{64}$/);
  assert.throws(() => createTokens({ client: repo, secret: "corto" }), /JWT_SECRET/);
});

test("throttle: bloquea tras N fallos y se libera al pasar la ventana", () => {
  let t = 0;
  const th = createThrottle({ max: 2, windowMs: 1000, now: () => t });
  th.fail("k"); assert.equal(th.retryAfter("k"), 0);
  th.fail("k"); assert.equal(th.retryAfter("k"), 1);
  t = 1001; assert.equal(th.retryAfter("k"), 0);
  th.fail("k"); th.reset("k"); assert.equal(th.retryAfter("k"), 0);
});

test("AuthError lleva el status HTTP", () => {
  assert.equal(new AuthError("x", 404).status, 404);
  assert.equal(new AuthError("x").status, 400);
});

// ── Flujo HTTP completo, con el mismo cableado que server.js (src/app.js) ────────────────────────────
async function withServer(fn) {
  const repo = createMemoryRepo();
  const tokens = createTokens({ client: repo, secret: SECRET });
  const tenants = createTenantManager({ client: repo, tenantOptions: { connect: false } });
  const { app } = createApp({ client: repo, tokens, tenants });
  const srv = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  const base = `http://127.0.0.1:${srv.address().port}`;

  // Un "navegador": guarda las cookies como lo haría uno de verdad (por nombre; Max-Age=0 la borra).
  const browser = () => {
    const jar = new Map();
    const call = async (method, p, { body, csrf = true } = {}) => {
      const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
      const headers = { ...(body && { "Content-Type": "application/json" }), ...(csrf && { [CSRF_HEADER]: CSRF_VALUE }), ...(cookie && { Cookie: cookie }) };
      const r = await fetch(base + p, { method, headers, body: body && JSON.stringify(body) });
      const setCookies = r.headers.getSetCookie();
      for (const c of setCookies) {
        const [pair] = c.split(";");
        const [k, v] = pair.split("=");
        if (/Max-Age=0/.test(c)) jar.delete(k); else jar.set(k, v);
      }
      return { status: r.status, body: await r.json().catch(() => null), setCookies };
    };
    return { call, jar };
  };
  const register = async (username, extra = {}) => {
    const b = browser();
    const r = await b.call("POST", "/api/auth/register", { body: { username, email: `${username}@mail.com`, password: PW, ...extra } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return Object.assign(b, { user: r.body });
  };
  const login = async (username, password = PW) => {
    const b = browser();
    const r = await b.call("POST", "/api/auth/login", { body: { username, password } });
    return Object.assign(b, { status: r.status, user: r.body });
  };
  try { await fn({ browser, register, login, repo, tokens, tenants, base }); }
  finally { await tenants.stopAll(); await new Promise((r) => srv.close(r)); }
}

test("HTTP: registro abierto deja la sesión iniciada; sin sesión todo /api devuelve 401", async () => {
  await withServer(async ({ browser, register }) => {
    const anon = browser();
    assert.equal((await anon.call("GET", "/api/state")).status, 401);
    assert.equal((await anon.call("GET", "/api/auth/me")).status, 401);

    const ana = await register("ana");
    assert.equal(ana.user.role, "admin");
    assert.equal((await ana.call("GET", "/api/auth/me")).body.email, "ana@mail.com");
    const state = await ana.call("GET", "/api/state");
    assert.equal(state.status, 200);
    assert.equal(state.body.config.dryRun, true); // cuenta nueva: config por defecto
    assert.equal(state.body.instagram.webhookPath, `/webhooks/instagram/${ana.user.id}`);

    const dup = await anon.call("POST", "/api/auth/register", { body: { username: "ana", email: "otra@mail.com", password: PW } });
    assert.equal(dup.status, 409);
  });
});

test("HTTP: cookies HttpOnly + SameSite=Strict; el refresh solo viaja a /api/auth", async () => {
  await withServer(async ({ browser }) => {
    const r = await browser().call("POST", "/api/auth/register", { body: { username: "ana", email: "ana@mail.com", password: PW } });
    const [at, rt] = ["at=", "rt="].map((p) => r.setCookies.find((c) => c.startsWith(p)));
    for (const c of [at, rt]) { assert.match(c, /HttpOnly/); assert.match(c, /SameSite=Strict/); }
    assert.match(at, /Path=\//);
    assert.match(rt, /Path=\/api\/auth/);
    assert.match(at, /Max-Age=900/);
  });
});

test("HTTP: login por usuario o email; incorrecto da 401 y después de varios intentos 429", async () => {
  await withServer(async ({ register, login }) => {
    await register("ana");
    assert.equal((await login("ana@mail.com")).status, 200);
    assert.equal((await login("nadie")).status, 401);
    for (let i = 0; i < 5; i++) assert.equal((await login("ana", "incorrecta-123")).status, 401);
    assert.equal((await login("ana")).status, 429); // bloqueado aunque ahora la clave sea correcta
  });
});

test("HTTP: el registro se limita por IP", async () => {
  await withServer(async ({ browser }) => {
    const b = browser();
    for (let i = 0; i < 5; i++) assert.equal((await b.call("POST", "/api/auth/register", { body: { username: `u${i}xx`, email: `u${i}@mail.com`, password: PW } })).status, 200);
    assert.equal((await b.call("POST", "/api/auth/register", { body: { username: "u9xx", email: "u9@mail.com", password: PW } })).status, 429);
  });
});

test("HTTP: sin el header del panel, los pedidos que modifican se rechazan (CSRF)", async () => {
  await withServer(async ({ register, browser }) => {
    const ana = await register("ana");
    assert.equal((await ana.call("PUT", "/api/config", { body: { dryRun: false }, csrf: false })).status, 403);
    assert.equal((await browser().call("POST", "/api/auth/login", { body: { username: "ana", password: PW }, csrf: false })).status, 403);
    assert.equal((await ana.call("PUT", "/api/config", { body: { dryRun: false } })).status, 200);
  });
});

test("HTTP: refresh renueva la sesión sin access token; cerrar sesión la invalida", async () => {
  await withServer(async ({ register }) => {
    const ana = await register("ana");
    const oldAccess = ana.jar.get("at");
    ana.jar.delete("at"); // venció el access token
    assert.equal((await ana.call("GET", "/api/state")).status, 401);
    assert.equal((await ana.call("POST", "/api/auth/refresh")).status, 200);
    assert.notEqual(ana.jar.get("at"), oldAccess);
    assert.equal((await ana.call("GET", "/api/state")).status, 200);

    const stolen = ana.jar.get("at");
    assert.equal((await ana.call("POST", "/api/auth/logout")).status, 200);
    assert.equal(ana.jar.size, 0);
    assert.equal((await ana.call("POST", "/api/auth/refresh")).status, 401);
    ana.jar.set("at", stolen); // la cookie copiada antes de cerrar sesión ya no sirve
    assert.equal((await ana.call("GET", "/api/state")).status, 401);
  });
});

test("HTTP: cada cuenta ve y cambia solo lo suyo (modelo, config, estilo)", async () => {
  await withServer(async ({ register }) => {
    const ana = await register("ana"), beto = await register("beto");
    await ana.call("PUT", "/api/config", { body: { provider: { model: "modelo-de-ana", apiKey: "sk-ana-1234" }, ownerName: "Ana" } });
    await ana.call("PUT", "/api/about", { body: { text: "soy ana" } });
    await beto.call("PUT", "/api/config", { body: { provider: { model: "modelo-de-beto" } } });

    const a = (await ana.call("GET", "/api/state")).body, b = (await beto.call("GET", "/api/state")).body;
    assert.equal(a.config.provider.model, "modelo-de-ana");
    assert.equal(a.config.provider.apiKey, "••••1234"); // la clave nunca sale entera
    assert.equal(b.config.provider.model, "modelo-de-beto");
    assert.equal(b.config.provider.apiKey, "");
    assert.equal(b.config.ownerName, "");
    assert.equal((await beto.call("GET", "/api/about")).body.text, "");
    assert.equal((await ana.call("GET", "/api/about")).body.text, "soy ana");
  });
});

test("HTTP: los datos de la cuenta quedan en el store y sobreviven a un reinicio del bot", async () => {
  await withServer(async ({ register, repo, tenants }) => {
    const ana = await register("ana");
    await ana.call("PUT", "/api/config", { body: { provider: { model: "persistente" } } });
    await tenants.stop(ana.user.id); // como reiniciar el proceso: se guarda lo pendiente y se olvida la caché
    const saved = await repo.listDocuments(ana.user.id, "config");
    assert.equal(saved[0].value.provider.model, "persistente");
    assert.equal((await ana.call("GET", "/api/state")).body.config.provider.model, "persistente");
  });
});

test("HTTP: solo el admin administra cuentas; borrar una cierra sus sesiones y borra sus datos", async () => {
  await withServer(async ({ register, repo, login }) => {
    const admin = await register("ana"), beto = await register("beto");
    assert.equal((await beto.call("GET", "/api/users")).status, 403);
    const list = await admin.call("GET", "/api/users");
    assert.equal(list.body.users.length, 2);
    assert.ok(list.body.users.every((u) => !("passwordHash" in u)));

    await beto.call("PUT", "/api/config", { body: { ownerName: "Beto" } });
    assert.equal((await admin.call("DELETE", `/api/users/${admin.user.id}`)).status, 400); // no a sí mismo
    assert.equal((await admin.call("PATCH", `/api/users/${admin.user.id}`, { body: { role: "user" } })).status, 400);

    assert.equal((await admin.call("PATCH", `/api/users/${beto.user.id}`, { body: { password: "otra-clave-larga" } })).status, 200);
    assert.equal((await beto.call("GET", "/api/state")).status, 401); // cambiarle la clave cierra sus sesiones
    assert.equal((await beto.call("POST", "/api/auth/refresh")).status, 401);
    const beto2 = await login("beto", "otra-clave-larga");
    assert.equal(beto2.status, 200);

    assert.equal((await admin.call("DELETE", `/api/users/${beto.user.id}`)).status, 200);
    assert.equal((await beto2.call("GET", "/api/state")).status, 401);
    assert.equal((await repo.listDocuments(beto.user.id)).length, 0);
    assert.equal((await login("beto", "otra-clave-larga")).status, 401);
  });
});

test("HTTP: cambiar la propia contraseña pide la actual y cierra las otras sesiones", async () => {
  await withServer(async ({ register, login }) => {
    const a1 = await register("ana"), a2 = await login("ana");
    assert.equal((await a1.call("PUT", "/api/auth/password", { body: { current: "mal-mal-mal", next: "nueva-clave-larga" } })).status, 400);
    assert.equal((await a1.call("PUT", "/api/auth/password", { body: { current: PW, next: "nueva-clave-larga" } })).status, 200);
    assert.equal((await a1.call("GET", "/api/state")).status, 200);
    assert.equal((await a2.call("GET", "/api/state")).status, 401);
    assert.equal((await a2.call("POST", "/api/auth/refresh")).status, 401);
  });
});

test("HTTP: el webhook de Instagram es por cuenta y usa su verify token", async () => {
  await withServer(async ({ register, base }) => {
    const ana = await register("ana");
    await ana.call("PUT", "/api/instagram/config", { body: { verifyToken: "token-de-ana" } });
    const url = (id, token) => `${base}/webhooks/instagram/${id}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=123`;
    const ok = await fetch(url(ana.user.id, "token-de-ana"));
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "123");
    assert.equal((await fetch(url(ana.user.id, "otro"))).status, 403);
    assert.equal((await fetch(url("00000000-0000-4000-8000-000000000000", "token-de-ana"))).status, 404);
    assert.equal((await fetch(url("no-es-uuid", "x"))).status, 404);
  });
});
