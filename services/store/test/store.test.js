// Corre contra el repo en memoria y, si hay TEST_DATABASE_URL, también contra PostgreSQL de verdad.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import pg from "pg";
import { createApp } from "../src/app.js";
import { createMemoryRepo } from "../src/repo-memory.js";
import { createPostgresRepo, migrate } from "../src/repo-postgres.js";

const TOKEN = "t".repeat(32);
const hash = () => crypto.randomBytes(32).toString("hex");
const later = (ms = 60_000) => new Date(Date.now() + ms).toISOString();

async function serve(repo) {
  const server = createApp({ repo, apiToken: TOKEN }).listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, token = TOKEN) => {
    const res = await fetch(base + path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: res.status === 204 ? null : await res.json() };
  };
  return { call, close: () => server.close() };
}

const backends = [["memoria", async () => ({ repo: createMemoryRepo(), end: () => {} })]];
if (process.env.TEST_DATABASE_URL) backends.push(["postgres", async () => {
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await pool.query("DROP TABLE IF EXISTS documents, refresh_tokens, users");
  await migrate(pool);
  return { repo: createPostgresRepo(pool), end: () => pool.end() };
}]);

for (const [name, make] of backends) {
  test(`[${name}] usuarios, tokens y documentos`, async (t) => {
    const { repo, end } = await make();
    const { call, close } = await serve(repo);
    t.after(async () => { close(); await end(); });

    await t.test("pide el token de servicio", async () => {
      assert.equal((await call("GET", "/users", undefined, "otro")).status, 401);
      assert.equal((await call("GET", "/users", undefined, "")).status, 401);
    });

    let ana, beto;
    await t.test("la primera cuenta es admin, las demás user; usuario y email únicos", async () => {
      ana = (await call("POST", "/users", { username: "ana", email: "ana@x.com", passwordHash: "h1" })).body;
      beto = (await call("POST", "/users", { username: "beto", email: "beto@x.com", passwordHash: "h2" })).body;
      assert.equal(ana.role, "admin");
      assert.equal(beto.role, "user");
      assert.equal((await call("POST", "/users", { username: "ana", email: "otra@x.com", passwordHash: "h" })).status, 409);
      assert.match((await call("POST", "/users", { username: "carla", email: "ana@x.com", passwordHash: "h" })).body.error, /email/);
      assert.equal((await call("POST", "/users", { username: "x", email: "y", passwordHash: "h", role: "root" })).status, 400);
    });

    await t.test("busca por usuario o email, actualiza y valida ids", async () => {
      assert.equal((await call("GET", "/users/by-login/ana@x.com")).body.id, ana.id);
      assert.equal((await call("GET", "/users/by-login/beto")).body.passwordHash, "h2");
      assert.equal((await call("GET", "/users/by-login/nadie")).status, 404);
      assert.equal((await call("GET", "/users/no-es-uuid")).status, 404);
      assert.equal((await call("PATCH", `/users/${beto.id}`, { passwordHash: "h3" })).body.passwordHash, "h3");
      assert.equal((await call("GET", "/users")).body.users.length, 2);
    });

    await t.test("documentos aislados por usuario, con namespaces y claves con barra", async () => {
      assert.equal((await call("PUT", `/users/${ana.id}/documents/config/main`, { value: { provider: { model: "a" } } })).status, 204);
      await call("PUT", `/users/${ana.id}/documents/wa:style/${encodeURIComponent("contacts/549/notes")}`, { value: "le hablo de vos" });
      await call("PUT", `/users/${beto.id}/documents/config/main`, { value: { provider: { model: "b" } } });
      await call("PUT", `/users/${ana.id}/documents/config/main`, { value: { provider: { model: "a2" } } }); // upsert

      const all = (await call("GET", `/users/${ana.id}/documents`)).body.documents;
      assert.equal(all.length, 2);
      assert.equal(all.find((d) => d.namespace === "config").value.provider.model, "a2");
      assert.equal(all.find((d) => d.namespace === "wa:style").key, "contacts/549/notes");
      const onlyCfg = (await call("GET", `/users/${beto.id}/documents?namespace=config`)).body.documents;
      assert.deepEqual(onlyCfg.map((d) => d.value.provider.model), ["b"]);

      const batch = Array.from({ length: 50 }, (_, i) => ({ namespace: "wa:auth", key: `pre-key-${i}`, value: { i } }));
      assert.equal((await call("PUT", `/users/${ana.id}/documents`, { documents: batch })).status, 204);
      assert.equal((await call("PUT", `/users/${ana.id}/documents`, { documents: batch.slice(0, 1) })).status, 204); // upsert
      assert.equal((await call("GET", `/users/${ana.id}/documents?namespace=wa:auth`)).body.documents.length, 50);
      assert.equal((await call("PUT", `/users/${ana.id}/documents`, { documents: [{ namespace: "x" }] })).status, 400);
      await call("DELETE", `/users/${ana.id}/documents/wa:auth`);

      await call("DELETE", `/users/${ana.id}/documents/wa:style`);
      assert.equal((await call("GET", `/users/${ana.id}/documents`)).body.documents.length, 1);
      assert.equal((await call("PUT", `/users/${crypto.randomUUID()}/documents/config/main`, { value: 1 })).status, 404);
      assert.equal((await call("PUT", `/users/${ana.id}/documents/con%20espacio/x`, { value: 1 })).status, 400);
    });

    await t.test("refresh tokens: rotación y detección de reuso", async () => {
      const first = hash(), second = hash(), third = hash();
      assert.equal((await call("POST", "/refresh-tokens", { tokenHash: first, userId: ana.id, expiresAt: later() })).status, 204);
      const r1 = (await call("POST", "/refresh-tokens/rotate", { oldHash: first, tokenHash: second, expiresAt: later() })).body;
      assert.deepEqual(r1, { status: "ok", userId: ana.id });
      const reused = (await call("POST", "/refresh-tokens/rotate", { oldHash: first, tokenHash: third, expiresAt: later() })).body;
      assert.deepEqual(reused, { status: "reused", userId: ana.id });
      assert.equal((await call("POST", "/refresh-tokens/rotate", { oldHash: hash(), tokenHash: third, expiresAt: later() })).body.status, "invalid");

      const expired = hash();
      await call("POST", "/refresh-tokens", { tokenHash: expired, userId: ana.id, expiresAt: later(-1000) });
      assert.equal((await call("POST", "/refresh-tokens/rotate", { oldHash: expired, tokenHash: hash(), expiresAt: later() })).body.status, "invalid");

      await call("DELETE", `/users/${ana.id}/refresh-tokens`);
      assert.equal((await call("POST", "/refresh-tokens/rotate", { oldHash: second, tokenHash: hash(), expiresAt: later() })).body.status, "invalid");
      assert.equal((await call("POST", "/refresh-tokens", { tokenHash: "corto", userId: ana.id, expiresAt: later() })).status, 400);
    });

    await t.test("borrar un usuario borra sus documentos y tokens", async () => {
      const tok = hash();
      await call("POST", "/refresh-tokens", { tokenHash: tok, userId: beto.id, expiresAt: later() });
      assert.equal((await call("DELETE", `/users/${beto.id}`)).status, 204);
      assert.equal((await call("GET", `/users/${beto.id}`)).status, 404);
      assert.equal((await call("GET", `/users/${beto.id}/documents`)).body.documents.length, 0);
      assert.equal((await call("POST", "/refresh-tokens/rotate", { oldHash: tok, tokenHash: hash(), expiresAt: later() })).body.status, "invalid");
      assert.equal((await call("DELETE", `/users/${beto.id}`)).status, 404);
    });
  });
}

test("createApp exige un token de servicio largo", () => {
  assert.throws(() => createApp({ repo: createMemoryRepo(), apiToken: "corto" }), /24 caracteres/);
});
