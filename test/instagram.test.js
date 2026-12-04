import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import express from "express";
import { createInstagramAdapter, isValidSignature, verifyChallenge, WINDOW_MS } from "../src/adapters/instagram.js";
import { createInstagramWebhookRouter } from "../src/routes/instagram-webhook.js";
import { instagramView, instagramPatch, publicInstagramConfig, withoutMaskedSecrets } from "../src/instagram-config.js";
import { createConversationService } from "../src/conversation.js";
import { parseInstagramExport, parseChatExport } from "../src/style.js";

const ACCOUNT = "17840000000000001";
const USER = "6543210987654321";
const sign = (body, secret) => "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");

// Graph API falsa: registra los pedidos y contesta según la ruta.
function fakeGraph({ failSend = false, failQuoted = false } = {}) {
  const calls = [];
  let n = 0;
  const fetch = async (url, opts = {}) => {
    const u = new URL(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ path: u.pathname, method: opts.method ?? "GET", body, params: Object.fromEntries(u.searchParams) });
    const json = (data, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => data });
    if (u.pathname.endsWith("/me")) return json({ user_id: ACCOUNT, username: "mi_cuenta" });
    if (u.pathname.endsWith("/me/messages")) {
      if (body.sender_action) return json({ recipient_id: USER });
      if (failQuoted && body.reply_to) return json({ error: { message: "Invalid message id" } }, false);
      return failSend ? json({ error: { message: "falló" } }, false) : json({ recipient_id: USER, message_id: `mid.bot${++n}` });
    }
    if (u.pathname.endsWith(`/${USER}`)) return json({ username: "ana.ig", name: "Ana", follower_count: 120, is_user_follow_business: true });
    return json({ error: { message: "ruta desconocida" } }, false);
  };
  return { fetch, calls };
}

function setupAdapter(opts = {}) {
  let time = 1_000_000;
  const cfg = { accessToken: "tok", apiVersion: "v23.0", tokenRefreshedAt: time, appSecret: "s3cret", ...opts.cfg };
  const graph = fakeGraph(opts);
  const received = [];
  const adapter = createInstagramAdapter({
    getConfig: () => cfg,
    updateConfig: (p) => Object.assign(cfg, p),
    onMessage: (m) => received.push(m),
    fetch: graph.fetch,
    now: () => time,
    wait: async () => {},
  });
  return { adapter, received, graph, cfg, advance: (ms) => { time += ms; }, get time() { return time; } };
}

const incoming = (text, { mid = "mid.1", from = USER, echo = false, timestamp } = {}) => ({
  object: "instagram",
  entry: [{ id: ACCOUNT, time: 1, messaging: [{
    sender: { id: echo ? ACCOUNT : from }, recipient: { id: echo ? from : ACCOUNT }, timestamp,
    message: { mid, text, ...(echo && { is_echo: true }) },
  }] }],
});

test("firma del webhook: válida, inválida y sin app secret", () => {
  const body = Buffer.from('{"object":"instagram"}');
  assert.equal(isValidSignature(body, sign(body, "abc"), "abc"), true);
  assert.equal(isValidSignature(body, sign(body, "otra"), "abc"), false);
  assert.equal(isValidSignature(body, "sha256=corta", "abc"), false);
  assert.equal(isValidSignature(body, sign(body, "abc"), ""), false);
  assert.equal(isValidSignature(body, undefined, "abc"), false);
});

test("suscripción del webhook: devuelve el challenge solo con el verify token correcto", () => {
  const q = { "hub.mode": "subscribe", "hub.verify_token": "vt", "hub.challenge": "123" };
  assert.equal(verifyChallenge(q, "vt"), "123");
  assert.equal(verifyChallenge(q, "otro"), null);
  assert.equal(verifyChallenge(q, ""), null);
});

test("start valida el token y guarda la cuenta; sin token queda desconectado", async () => {
  const t = setupAdapter();
  await t.adapter.start();
  assert.equal(t.adapter.isConnected(), true);
  assert.equal(t.cfg.accountId, ACCOUNT);
  assert.equal(t.cfg.username, "mi_cuenta");
  t.adapter.stop();

  const sinToken = setupAdapter({ cfg: { accessToken: "" } });
  await sinToken.adapter.start();
  assert.equal(sinToken.adapter.isConnected(), false);
  assert.equal(sinToken.graph.calls.length, 0);
});

test("un DM se traduce al mensaje neutro del núcleo con @usuario", async () => {
  const t = setupAdapter();
  await t.adapter.start();
  await t.adapter.handleWebhook(incoming("hola!"));
  assert.equal(t.received.length, 1);
  const [m] = t.received;
  assert.deepEqual(m.phones, [USER]);
  assert.equal(m.address, USER);
  assert.equal(m.text, "hola!");
  assert.equal(m.fromOwner, false);
  assert.equal(m.pushName, "ana.ig");
  assert.equal(m.senderLabel, "@ana.ig");
});

test("sin conexión no se consulta la API: el mensaje llega igual, con el id como etiqueta", async () => {
  const t = setupAdapter();
  await t.adapter.handleWebhook(incoming("hola!"));
  assert.equal(t.graph.calls.length, 0);
  assert.equal(t.received[0].senderLabel, `Instagram ${USER}`);
});

test("se ignoran adjuntos sin texto, mensajes borrados y otros objetos", async () => {
  const t = setupAdapter();
  const noText = incoming("x"); delete noText.entry[0].messaging[0].message.text;
  const deleted = incoming("x"); deleted.entry[0].messaging[0].message.is_deleted = true;
  await t.adapter.handleWebhook(noText);
  await t.adapter.handleWebhook(deleted);
  await t.adapter.handleWebhook({ ...incoming("hola"), object: "page" });
  assert.equal(t.received.length, 0);
});

test("ecos: lo que mandó el bot se descarta (aunque el eco llegue antes que el id); lo tuyo es fromOwner", async () => {
  const t = setupAdapter();
  await t.adapter.start();
  await t.adapter.handleWebhook(incoming("hola"));
  await t.adapter.messenger.send(USER, "todo bien?");
  // Eco con el id que devolvió la API
  await t.adapter.handleWebhook(incoming("todo bien?", { echo: true, mid: "mid.bot1" }));
  // Eco que llega con otro id pero mismo texto y destinatario (antes de que la API contestara)
  await t.adapter.messenger.send(USER, "dale");
  await t.adapter.handleWebhook(incoming("dale", { echo: true, mid: "mid.distinto" }));
  // Mensaje escrito a mano desde la app
  await t.adapter.handleWebhook(incoming("te escribo yo", { echo: true, mid: "mid.manual" }));
  assert.deepEqual(t.received.map((m) => [m.text, m.fromOwner]), [["hola", false], ["te escribo yo", true]]);
  assert.deepEqual(t.received[1].phones, [USER]);
});

test("send y typing usan la Graph API con el formato de Instagram (con y sin reply_to)", async () => {
  const t = setupAdapter();
  await t.adapter.start();
  await t.adapter.messenger.showTyping(USER, 1000);
  await t.adapter.messenger.send(USER, "hola", { quoted: "mid.x" });
  await t.adapter.messenger.send(USER, "todo bien?");
  const posts = t.graph.calls.filter((c) => c.method === "POST");
  assert.deepEqual(posts.map((c) => c.body), [
    { recipient: { id: USER }, sender_action: "typing_on" },
    { recipient: { id: USER }, message: { text: "hola" }, reply_to: { mid: "mid.x" } },
    { recipient: { id: USER }, message: { text: "todo bien?" } },
  ]);
  assert.equal(posts[1].path, "/v23.0/me/messages");
  assert.equal(posts[1].params.access_token, "tok");
});

test("si Instagram rechaza reply_to, reintenta sin citar para no perder el mensaje", async () => {
  const t = setupAdapter({ failQuoted: true });
  await t.adapter.start();
  await t.adapter.messenger.send(USER, "hola", { quoted: "mid.viejo" });
  const posts = t.graph.calls.filter((c) => c.method === "POST");
  assert.deepEqual(posts.map((c) => c.body), [
    { recipient: { id: USER }, message: { text: "hola" }, reply_to: { mid: "mid.viejo" } },
    { recipient: { id: USER }, message: { text: "hola" } },
  ]);
});

test("conversación en Instagram: múltiples mensajes seguidos y cita a un mensaje específico", async () => {
  const t = setupAdapter();
  let config = {
    dryRun: false, paused: false, debounceMinSec: 0, debounceMaxSec: 0, manualPauseMin: 30, ownerNumber: "",
    burst: { min: 2, max: 3 }, typing: { minSec: 1, maxSec: 1 }, sensitiveTopics: [], followUp: { enabled: false },
    contacts: [{ number: USER, enabled: true, paused: false }],
  };
  const timers = [];
  const conversation = createConversationService({
    getConfig: () => config,
    updateConfig: (p) => { config = { ...config, ...p }; },
    history: { get: () => [], set() {}, save() {} },
    messenger: t.adapter.messenger,
    respond: async () => ({
      parts: [
        { text: "jaja sí mal", replyTo: 2 },
        { text: "después te cuento bien", replyTo: null },
      ],
      blocked: null,
    }),
    findContact: (contacts, ids) => contacts.find((c) => ids.includes(c.number)),
    clock: { now: () => t.time, random: () => 0, setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer() {} },
  });
  await t.adapter.start();
  const forward = async (ev) => {
    await t.adapter.handleWebhook(ev);
    while (t.received.length) conversation.receive(t.received.shift());
  };
  await forward(incoming("che fuiste al gym?", { mid: "mid.1", timestamp: t.time }));
  await forward(incoming("re llovía hoy", { mid: "mid.2", timestamp: t.time }));
  await timers[0]();
  const posts = t.graph.calls.filter((c) => c.method === "POST");
  assert.deepEqual(posts.map((c) => c.body), [
    { recipient: { id: USER }, sender_action: "typing_on" },
    { recipient: { id: USER }, message: { text: "jaja sí mal" }, reply_to: { mid: "mid.2" } },
    { recipient: { id: USER }, sender_action: "typing_on" },
    { recipient: { id: USER }, message: { text: "después te cuento bien" } },
  ]);
  t.adapter.stop();
});

test("sin conexión o fuera de la ventana de 24 h no se envía", async () => {
  const t = setupAdapter();
  await assert.rejects(t.adapter.messenger.send(USER, "hola"), /no está conectado/);
  await t.adapter.start();
  await t.adapter.handleWebhook(incoming("hola", { timestamp: t.time }));
  t.advance(WINDOW_MS + 1);
  await assert.rejects(t.adapter.messenger.send(USER, "hola"), /24 h/);
});

test("si la API falla al enviar, el texto no queda marcado como eco del bot", async () => {
  const t = setupAdapter({ failSend: true });
  await t.adapter.start();
  await assert.rejects(t.adapter.messenger.send(USER, "hola"), /falló/);
  await t.adapter.handleWebhook(incoming("hola", { echo: true, mid: "mid.manual" }));
  assert.equal(t.received[0]?.fromOwner, true);
});

test("perfil para la bandeja: foto, usuario y seguidores", async () => {
  const t = setupAdapter();
  await t.adapter.start();
  const p = await t.adapter.fetchProfile(USER);
  assert.equal(p.instagram.username, "ana.ig");
  assert.equal(p.instagram.followers, 120);
  assert.equal(p.instagram.followsYou, true);
});

test("token viejo: se renueva antes de validar", async () => {
  const t = setupAdapter({ cfg: { tokenRefreshedAt: 0 } });
  const original = t.graph.fetch;
  const refreshed = [];
  const adapter = createInstagramAdapter({
    getConfig: () => t.cfg,
    updateConfig: (p) => Object.assign(t.cfg, p),
    onMessage: () => {},
    now: () => 10 * WINDOW_MS,
    fetch: async (url, opts) => {
      if (new URL(url).pathname === "/refresh_access_token") { refreshed.push(url); return { ok: true, status: 200, json: async () => ({ access_token: "nuevo" }) }; }
      return original(url, opts);
    },
  });
  await adapter.start();
  adapter.stop();
  assert.equal(refreshed.length, 1);
  assert.equal(t.cfg.accessToken, "nuevo");
  assert.equal(t.cfg.tokenRefreshedAt, 10 * WINDOW_MS);
});

test("vista de config: hereda lo general, no mezcla nada de WhatsApp y guarda todo bajo `instagram`", () => {
  const global = {
    dryRun: false, paused: false, ownerNumber: "549111", ownerName: "Lucas", provider: { model: "m" },
    typing: { minSec: 1, maxSec: 2 }, contacts: [{ number: "549111", enabled: true }], groups: { list: [1] },
    unknownInbox: { enabled: false, mode: "ai" },
    instagram: { dryRun: true, contacts: [{ id: USER, username: "ana.ig", enabled: true }], typing: { maxSec: 9 }, unknownInbox: { enabled: true } },
  };
  const v = instagramView(global);
  assert.equal(v.dryRun, true);
  assert.equal(v.ownerName, "Lucas");
  assert.equal(v.ownerNumber, "");
  assert.equal(v.platformName, "Instagram");
  assert.equal(v.groups, undefined);
  assert.deepEqual(v.typing, { minSec: 1, maxSec: 9 });
  assert.deepEqual(v.contacts, [{ id: USER, number: USER, username: "ana.ig", enabled: true }]);
  assert.equal(v.unknownInbox.enabled, true);
  assert.equal(v.unknownInbox.mode, "ai");

  const patch = instagramPatch({ ...v, contacts: [{ number: USER, enabled: false }], provider: { model: "x" } });
  assert.equal(patch.provider, undefined);
  assert.equal(patch.instagram.provider, undefined);
  assert.equal(patch.instagram.platformName, undefined);
  assert.equal(patch.instagram.ownerNumber, undefined);
  assert.deepEqual(patch.instagram.contacts, [{ id: USER, enabled: false }]);
});

test("token y app secret nunca llegan al panel, y si vuelven enmascarados no pisan los reales", () => {
  const pub = publicInstagramConfig({ accessToken: "IGAAtoken1234", appSecret: "secreto9876", verifyToken: "vt" });
  assert.ok(!pub.accessToken.includes("IGAAtoken"));
  assert.ok(pub.accessToken.endsWith("1234"));
  assert.ok(!pub.appSecret.includes("secreto"));
  assert.deepEqual(withoutMaskedSecrets({ accessToken: pub.accessToken, appSecret: "nuevo", dryRun: false }), { appSecret: "nuevo", dryRun: false });
});

test("el núcleo encuentra contactos de Instagram por id con findContact inyectado", async () => {
  const unknown = [], sent = [];
  let config = {
    dryRun: false, paused: false, debounceMinSec: 0, debounceMaxSec: 0, manualPauseMin: 30, ownerNumber: "",
    typing: { minSec: 0, maxSec: 0 }, sensitiveTopics: [], followUp: { enabled: false },
    contacts: [{ number: USER, enabled: true, paused: false }],
  };
  const timers = [];
  const conversation = createConversationService({
    getConfig: () => config,
    updateConfig: (p) => { config = { ...config, ...p }; },
    history: { get: () => [], set() {}, save() {} },
    messenger: { isConnected: () => true, addressFor: (x) => x, showTyping: async () => {}, send: async (a, text) => sent.push({ a, text }), notifyOwner: async () => {} },
    respond: async () => ({ parts: [{ text: "hola!" }], blocked: null }),
    onUnknown: (m) => unknown.push(m),
    findContact: (contacts, ids) => contacts.find((c) => ids.includes(c.number)),
    clock: { now: () => 0, random: () => 0, setTimer: (fn) => { timers.push(fn); return timers.length; }, clearTimer() {} },
  });
  conversation.receive({ phones: [USER], address: USER, text: "hola", ref: "m1", id: "m1", fromOwner: false, senderLabel: "@ana" });
  conversation.receive({ phones: ["999"], address: "999", text: "quién sos", ref: "m2", id: "m2", fromOwner: false, senderLabel: "@otro" });
  await timers[0]();
  assert.deepEqual(sent, [{ a: USER, text: "hola!" }]);
  assert.deepEqual(unknown.map((m) => m.senderLabel), ["@otro"]);
});

test("export de Instagram: orden cronológico, acentos/emojis arreglados y sin reacciones ni adjuntos", () => {
  const mojibake = (s) => Buffer.from(s, "utf8").toString("latin1");
  const raw = JSON.stringify({
    participants: [{ name: "Ana" }, { name: "Lucas" }],
    messages: [
      { sender_name: "Ana", timestamp_ms: 4, content: "Liked a message" },
      { sender_name: "Lucas", timestamp_ms: 3, content: mojibake("dale, después vemos 😂") },
      { sender_name: "Ana", timestamp_ms: 2, photos: [{ uri: "x.jpg" }] },
      { sender_name: "Ana", timestamp_ms: 1, content: mojibake("¿qué hacés?") },
    ],
  });
  const expected = [{ who: "Ana", text: "¿qué hacés?" }, { who: "Lucas", text: "dale, después vemos 😂" }];
  assert.deepEqual(parseInstagramExport(raw), expected);
  assert.deepEqual(parseChatExport(raw), expected);
  // Un .txt de WhatsApp sigue yendo por el parser de siempre
  assert.deepEqual(parseChatExport("12/3/24, 10:00 - Ana: hola"), [{ who: "Ana", text: "hola" }]);
});

test("ruta del webhook: GET con challenge, POST firmado 200 y sin firma 403", async () => {
  const got = [];
  const app = express();
  app.use("/wh", createInstagramWebhookRouter({
    verifyChallenge: (q) => (q["hub.verify_token"] === "vt" ? q["hub.challenge"] : null),
    receiveWebhook: (body, sig) => { got.push(body.toString()); return isValidSignature(body, sig, "s"); },
  }));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/wh`;
  try {
    const ok = await fetch(`${base}?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=42`);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "42");
    assert.equal((await fetch(`${base}?hub.verify_token=no`)).status, 403);
    const body = '{"object":"instagram","entry":[]}';
    const signed = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json", "X-Hub-Signature-256": sign(body, "s") }, body });
    assert.equal(signed.status, 200);
    assert.equal(got[0], body);
    const unsigned = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body });
    assert.equal(unsigned.status, 403);
  } finally { server.close(); }
});

test("login unificado (token EAA…): usa graph.facebook.com, la cuenta asignada, suscribe los mensajes y envía por /{id}/messages", async () => {
  const calls = [];
  const cfg = { accessToken: "EAAsuat", apiVersion: "v23.0", tokenRefreshedAt: 0 };
  const json = (data) => ({ ok: true, status: 200, json: async () => data });
  const adapter = createInstagramAdapter({
    getConfig: () => cfg,
    updateConfig: (p) => Object.assign(cfg, p),
    onMessage: () => {},
    wait: async () => {},
    fetch: async (url, opts = {}) => {
      const u = new URL(url);
      calls.push({ host: u.host, path: u.pathname, method: opts.method ?? "GET", params: Object.fromEntries(u.searchParams), body: opts.body && JSON.parse(opts.body) });
      if (u.pathname.endsWith("/me/assigned_instagram_accounts")) return json({ data: [{ id: ACCOUNT, username: "mi_cuenta" }] });
      if (u.pathname.endsWith("/subscribed_apps")) return json({ success: true });
      if (u.pathname.endsWith("/messages")) return json({ recipient_id: USER, message_id: "mid.x" });
      return json({});
    },
  });
  await adapter.start();
  adapter.stop();
  await adapter.start();
  adapter.stop();
  assert.equal(cfg.accountId, ACCOUNT);
  assert.equal(cfg.username, "mi_cuenta");
  assert.ok(calls.every((c) => c.host === "graph.facebook.com"));
  assert.ok(!calls.some((c) => c.path.includes("refresh_access_token")));
  const sub = calls.find((c) => c.path.endsWith("/subscribed_apps"));
  assert.equal(sub.path, `/v23.0/${ACCOUNT}/subscribed_apps`);
  assert.equal(sub.params.subscribed_fields, "messages");
  await adapter.start();
  await adapter.messenger.send(USER, "hola");
  adapter.stop();
  assert.equal(calls.at(-1).path, `/v23.0/${ACCOUNT}/messages`);
  assert.deepEqual(calls.at(-1).body, { recipient: { id: USER }, message: { text: "hola" } });
});
