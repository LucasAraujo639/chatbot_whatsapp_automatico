import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createConfig, loadConfig, DEFAULTS } from "../src/config.js";
import { createMemoryDocStore } from "../src/adapters/doc-store.js";
import { createCipher, parseKey } from "../src/secrets.js";

// La config de cada cuenta es el documento config/main de su doc-store.
const withSaved = (saved) => createMemoryDocStore(saved === undefined ? {} : { config: { main: saved } });

test("sin config guardada usa los valores por defecto (dryRun activo, seguimientos apagados)", () => {
  const { getConfig } = createConfig({ docs: withSaved() });
  assert.deepEqual(getConfig(), DEFAULTS);
  assert.equal(getConfig().dryRun, true);
  assert.equal(getConfig().followUp.enabled, false);
});

test("un documento roto no rompe: vuelve a los valores por defecto", () => {
  assert.deepEqual(createConfig({ docs: withSaved("{no es json") }).getConfig(), DEFAULTS);
  assert.deepEqual(createConfig({ docs: withSaved(null) }).getConfig(), DEFAULTS);
});

test("lo guardado pisa los defaults pero conserva los campos anidados no mencionados", () => {
  const c = createConfig({ docs: withSaved({ paused: true, provider: { model: "otro" }, followUp: { quietHours: { to: "09:00" } } }) }).getConfig();
  assert.equal(c.paused, true);
  assert.equal(c.provider.model, "otro");
  assert.equal(c.provider.baseUrl, DEFAULTS.provider.baseUrl);
  assert.equal(c.followUp.quietHours.to, "09:00");
  assert.equal(c.followUp.quietHours.from, DEFAULTS.followUp.quietHours.from);
  assert.deepEqual(c.followUp.delaysMin, DEFAULTS.followUp.delaysMin);
});

test("updateConfig mezcla el cambio, lo guarda en el store y lo devuelve", () => {
  const docs = withSaved();
  const { getConfig, updateConfig } = createConfig({ docs });
  const res = updateConfig({ typing: { maxSec: 9 }, contacts: [{ number: "5491100000000", enabled: true }] });
  assert.equal(res, getConfig());
  assert.equal(getConfig().typing.maxSec, 9);
  assert.equal(getConfig().typing.minSec, DEFAULTS.typing.minSec);
  assert.equal(docs.read("config", "main").contacts[0].number, "5491100000000");
});

test("updateConfig acumula cambios y al recargar se recupera lo último guardado", () => {
  const docs = withSaved();
  const { getConfig, updateConfig } = createConfig({ docs });
  updateConfig({ provider: { model: "x" } });
  updateConfig({ provider: { apiKey: "k" }, manualPauseMin: 45 });
  assert.deepEqual([getConfig().provider.model, getConfig().provider.apiKey], ["x", "k"]);
  assert.equal(loadConfig(docs).manualPauseMin, 45);
});

test("cada cuenta tiene su propia config (dos doc-stores no se mezclan)", () => {
  const a = createConfig({ docs: withSaved() }), b = createConfig({ docs: withSaved() });
  a.updateConfig({ provider: { model: "modelo-a" } });
  b.updateConfig({ provider: { model: "modelo-b" } });
  assert.equal(a.getConfig().provider.model, "modelo-a");
  assert.equal(b.getConfig().provider.model, "modelo-b");
});

test("los secretos se guardan cifrados y se leen en claro", () => {
  const cipher = createCipher(parseKey(crypto.randomBytes(32).toString("base64")));
  const docs = withSaved();
  const { updateConfig } = createConfig({ docs, cipher });
  updateConfig({ provider: { apiKey: "sk-secreta" }, instagram: { accessToken: "IGAA-token", appSecret: "shh" } });
  const stored = docs.read("config", "main");
  assert.match(stored.provider.apiKey, /^enc:v1:/);
  assert.match(stored.instagram.accessToken, /^enc:v1:/);
  assert.ok(!JSON.stringify(stored).includes("sk-secreta"));
  const reloaded = loadConfig(docs, cipher);
  assert.equal(reloaded.provider.apiKey, "sk-secreta");
  assert.equal(reloaded.instagram.appSecret, "shh");
  assert.throws(() => loadConfig(docs), /DATA_ENCRYPTION_KEY/); // sin la clave no se pueden leer
  assert.throws(() => loadConfig(docs, createCipher(crypto.randomBytes(32)))); // con otra clave tampoco
});

test("parseKey exige 32 bytes", () => {
  assert.equal(parseKey(""), null);
  assert.equal(parseKey(crypto.randomBytes(32).toString("hex")).length, 32);
  assert.throws(() => parseKey("corta"), /32 bytes/);
});
