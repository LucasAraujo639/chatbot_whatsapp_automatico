import test from "node:test";
import assert from "node:assert/strict";
import { createDocStore } from "../src/adapters/doc-store.js";
import { createStoreClient, StoreError } from "../src/adapters/store-client.js";
import { useStoreAuthState, hasStoredSession, clearStoredSession } from "../src/adapters/wa-auth-docs.js";
import { createMemoryDocStore } from "../src/adapters/doc-store.js";
import { createMemoryRepo } from "../services/store/src/repo-memory.js";
import { createApp as createStoreApp } from "../services/store/src/app.js";

const TOKEN = "x".repeat(32);

async function withStore(fn) {
  const repo = createMemoryRepo();
  const srv = createStoreApp({ repo, apiToken: TOKEN }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const client = createStoreClient({ url: `http://127.0.0.1:${srv.address().port}/`, token: TOKEN });
  try { await fn({ client, repo }); } finally { await new Promise((r) => srv.close(r)); }
}

test("store-client: misma interfaz que el repo, contra el servicio HTTP real", async () => {
  await withStore(async ({ client }) => {
    const u = await client.createUser({ username: "ana", email: "ana@mail.com", passwordHash: "h" });
    assert.equal((await client.getUser(u.id)).username, "ana");
    assert.equal(await client.getUser("00000000-0000-4000-8000-000000000000"), null);
    assert.equal((await client.findUserByLogin("ana@mail.com")).id, u.id);
    assert.equal(await client.findUserByLogin("nadie"), null);
    await assert.rejects(client.createUser({ username: "ana", email: "b@mail.com", passwordHash: "h" }), (e) => e instanceof StoreError && e.status === 409);

    assert.equal(await client.putDocument(u.id, "wa:style", "contacts/549/notes", "formal"), true);
    const docs = await client.listDocuments(u.id, "wa:style");
    assert.deepEqual(docs.map((d) => [d.key, d.value]), [["contacts/549/notes", "formal"]]);
    await client.deleteDocument(u.id, "wa:style", "contacts/549/notes");
    assert.equal((await client.listDocuments(u.id)).length, 0);
    assert.equal(await client.deleteUser(u.id), true);
    assert.equal(await client.deleteUser(u.id), false);
  });
});

test("store-client: token incorrecto o servicio caído dan StoreError", async () => {
  await withStore(async ({ client }) => {
    const bad = createStoreClient({ url: "http://127.0.0.1:1", token: TOKEN, timeoutMs: 500 });
    await assert.rejects(bad.listUsers(), (e) => e.status === 503);
    assert.ok(client);
  });
  assert.throws(() => createStoreClient({ url: "", token: TOKEN }), /STORE_URL/);
});

test("doc-store: hidrata, lee síncrono, agrupa escrituras y flush las manda en orden", async () => {
  const repo = createMemoryRepo();
  const u = await repo.createUser({ username: "ana", email: "a@mail.com", passwordHash: "h" });
  await repo.putDocument(u.id, "config", "main", { dryRun: true });
  const puts = [];
  const client = { ...repo, putDocument: (...a) => { puts.push(a.slice(1, 3).join("/")); return repo.putDocument(...a); } };

  const docs = await createDocStore({ client, userId: u.id, debounceMs: 10_000 }).hydrate();
  assert.deepEqual(docs.read("config", "main"), { dryRun: true });
  assert.equal(docs.read("nada", "x", "def"), "def");

  docs.write("wa:history", "549", [{ role: "user", content: "hola" }]);
  docs.write("wa:history", "549", [{ role: "user", content: "hola" }, { role: "assistant", content: "buenas" }]);
  docs.write("config", "main", { dryRun: false });
  assert.equal(puts.length, 0); // todavía en la ventana de debounce
  await docs.flush();
  assert.deepEqual(puts.sort(), ["config/main", "wa:history/549"]); // un solo PUT por documento
  assert.equal((await repo.listDocuments(u.id, "wa:history"))[0].value.length, 2);

  docs.remove("config", "main");
  docs.write("wa:auth", "creds", { a: 1 });
  docs.write("wa:auth", "pre-key-1", { b: 2 });
  docs.removeNamespace("wa:auth");
  await docs.flush();
  assert.deepEqual(await repo.listDocuments(u.id), [{ ...(await repo.listDocuments(u.id, "wa:history"))[0] }]);
  assert.deepEqual(docs.keys("wa:auth"), []);
});

test("doc-store: si el store falla, reintenta y no pierde la escritura", async () => {
  const repo = createMemoryRepo();
  const u = await repo.createUser({ username: "ana", email: "a@mail.com", passwordHash: "h" });
  let failures = 1;
  const errors = [];
  const client = { ...repo, putDocument: (...a) => (failures-- > 0 ? Promise.reject(new Error("caído")) : repo.putDocument(...a)) };
  const docs = await createDocStore({ client, userId: u.id, debounceMs: 1, retryMs: 5, onError: (e) => errors.push(e.message) }).hydrate();
  docs.write("config", "main", { ok: true });
  await new Promise((r) => setTimeout(r, 40));
  await docs.flush();
  assert.deepEqual(errors, ["caído"]);
  assert.deepEqual((await repo.listDocuments(u.id))[0].value, { ok: true });
});

test("sesión de WhatsApp en el store: credenciales y claves (con Buffers) van y vuelven", async () => {
  const docs = createMemoryDocStore();
  assert.equal(hasStoredSession(docs), false);
  const first = useStoreAuthState(docs);
  first.state.creds.me = { id: "5491100000000:1@s.whatsapp.net" };
  await first.saveCreds();
  await first.state.keys.set({ "pre-key": { 1: { public: Buffer.from([1, 2, 3]), private: Buffer.from([4, 5]) } }, session: { "549.0": null } });

  const stored = docs.dump()["wa:auth"];
  assert.ok(stored.creds && stored["pre-key-1"]);
  assert.equal(JSON.stringify(stored).includes("Buffer"), true); // serializado con el replacer de Baileys

  const again = useStoreAuthState(docs); // "reinicio": se lee lo guardado
  assert.equal(hasStoredSession(docs), true);
  assert.ok(Buffer.isBuffer(again.state.creds.noiseKey.private));
  assert.deepEqual(again.state.creds.noiseKey.private, first.state.creds.noiseKey.private);
  const keys = await again.state.keys.get("pre-key", ["1", "2"]);
  assert.deepEqual([...keys["1"].public], [1, 2, 3]);
  assert.equal(keys["2"], null);

  await again.state.keys.set({ "pre-key": { 1: null } });
  assert.equal((await again.state.keys.get("pre-key", ["1"]))["1"], null);
  clearStoredSession(docs);
  assert.equal(hasStoredSession(docs), false);
});
