import test from "node:test";
import assert from "node:assert/strict";
import { createDeliveryStore, createDeliveryService, formatDeliveryMessage } from "../src/deliveries.js";
import { createInstagramAdapter } from "../src/adapters/instagram.js";
import { buildSystemPrompt } from "../src/responder.js";

test("formatDeliveryMessage reemplaza {pack} y {url}, y nunca omite el link", () => {
  assert.equal(
    formatDeliveryMessage("Acá tenés tu {pack}: {url}", { packName: "Pack VIP", url: "https://ext.example/vip" }),
    "Acá tenés tu Pack VIP: https://ext.example/vip",
  );
  assert.equal(
    formatDeliveryMessage("Gracias por tu compra!", { packName: "Pack", url: "https://ext.example/1" }),
    "Gracias por tu compra!\nhttps://ext.example/1",
  );
});

test("store agrupa múltiples capturas pendientes del mismo contacto y persiste estados", () => {
  let saved = [];
  let t = 1000;
  const store = createDeliveryStore({ load: () => saved, save: (x) => { saved = x; }, now: () => (t += 10) });

  const first = store.record({ contactId: "ig1", username: "ana", attachments: [{ type: "image", url: "https://img/1.jpg" }], text: "ahí te pasé" });
  const second = store.record({ contactId: "ig1", username: "ana", attachments: [{ type: "image", url: "https://img/2.jpg" }] });

  assert.equal(first.id, second.id);
  assert.equal(store.list().length, 1);
  assert.equal(store.get(first.id).attachments.length, 2);

  store.markSent(first.id, { packId: "p1", packName: "Pack 1", deliveredUrl: "https://ext/1", deliveredText: "link" });
  assert.equal(store.get(first.id).status, "sent");

  // Una nueva compra después de enviado crea una entrada nueva
  const third = store.record({ contactId: "ig1", username: "ana", attachments: [{ type: "image", url: "https://img/3.jpg" }] });
  assert.notEqual(third.id, first.id);
  assert.equal(store.list().length, 2);
});

test("servicio: recordReceipt pausa y confirma; approve envía link editable, registra historial y reactiva", async () => {
  let saved = [];
  const store = createDeliveryStore({ load: () => saved, save: (x) => { saved = x; }, now: () => 5000 });
  const sent = [];
  const paused = [];
  const history = [];
  const cfg = {
    dryRun: false,
    sales: {
      enabled: true,
      mercadopago: "mi.alias.mp",
      receiptReply: "Ahí enseguida te paso el link",
      deliveryTemplate: "Acá tenés tu {pack}: {url}",
      deliveryFollowUp: "que lo disfrutes mucho bb 🔥 después contame qué te pareció",
      packs: [{ id: "p1", name: "Pack básico", price: "$5000", url: "https://ext/basico" }],
    },
  };
  const messenger = {
    isConnected: () => true,
    addressFor: (id) => id,
    send: async (to, text) => sent.push({ to, text }),
  };

  const svc = createDeliveryService({
    store,
    getConfig: () => cfg,
    messenger,
    recordHistory: (id, entries) => history.push({ id, entries }),
    setContactPaused: (id, p) => paused.push({ id, p }),
  });

  const entry = await svc.recordReceipt({
    contactId: "ig42",
    username: "cliente",
    attachments: [{ type: "image", url: "https://img/mp.jpg" }],
  });

  assert.deepEqual(paused, [{ id: "ig42", p: true }]);
  assert.deepEqual(sent, [{ to: "ig42", text: "Ahí enseguida te paso el link" }]);
  assert.equal(history.length, 1);

  // Aprobar editando el link antes de enviar: manda el link y el mensaje aparte en dos burbujas
  const approved = await svc.approve(entry.id, { packId: "p1", url: "https://ext/link-unico-99" });
  assert.equal(approved.status, "sent");
  assert.equal(approved.deliveredUrl, "https://ext/link-unico-99");
  assert.equal(sent[1].text, "Acá tenés tu Pack básico: https://ext/link-unico-99");
  assert.equal(sent[2].text, "que lo disfrutes mucho bb 🔥 después contame qué te pareció");
  assert.deepEqual(paused.at(-1), { id: "ig42", p: false });
  assert.equal(history.at(-1).entries.length, 2);
  assert.equal(history.at(-1).entries[0].role, "assistant");
  assert.equal(history.at(-1).entries[1].content, "que lo disfrutes mucho bb 🔥 después contame qué te pareció");

  // Si deliveryFollowUp queda vacío, solo manda el mensaje del pack
  cfg.sales.deliveryFollowUp = "";
  const countBefore = sent.length;
  await svc.sendManual({ contactId: "ig42", packId: "p1", url: "https://ext/solo-uno" });
  assert.equal(sent.length, countBefore + 1);
  assert.equal(sent.at(-1).text, "Acá tenés tu Pack básico: https://ext/solo-uno");

  // No se puede aprobar dos veces
  await assert.rejects(() => svc.approve(entry.id, { packId: "p1" }), { status: 409 });
});

test("servicio: reject marca rechazado y reactiva el chat", async () => {
  let saved = [];
  const store = createDeliveryStore({ load: () => saved, save: (x) => { saved = x; } });
  const paused = [];
  const svc = createDeliveryService({
    store,
    getConfig: () => ({ dryRun: true, sales: { receiptReply: "" } }),
    messenger: { isConnected: () => false, addressFor: (id) => id, send: async () => {} },
    setContactPaused: (id, p) => paused.push({ id, p }),
  });

  const entry = await svc.recordReceipt({ contactId: "ig9", attachments: [{ type: "image", url: "https://img/x.jpg" }] });
  const rejected = svc.reject(entry.id);
  assert.equal(rejected.status, "rejected");
  assert.deepEqual(paused.at(-1), { id: "ig9", p: false });
});

test("adaptador Instagram captura imágenes adjuntas (con o sin texto) y sigue ignorando otros adjuntos sin texto", async () => {
  const received = [];
  const adapter = createInstagramAdapter({
    getConfig: () => ({ accessToken: "" }),
    onMessage: (m) => received.push(m),
    now: () => 1000,
  });

  await adapter.handleWebhook({
    object: "instagram",
    entry: [{
      id: "acc",
      messaging: [
        {
          sender: { id: "u1" },
          recipient: { id: "acc" },
          message: { mid: "m1", attachments: [{ type: "image", payload: { url: "https://cdn.ig/receipt.jpg" } }] },
        },
        {
          sender: { id: "u2" },
          recipient: { id: "acc" },
          message: { mid: "m2", attachments: [{ type: "audio", payload: { url: "https://cdn.ig/voice.mp4" } }] },
        },
      ],
    }],
  });

  assert.equal(received.length, 1);
  assert.equal(received[0].address, "u1");
  assert.equal(received[0].text, "");
  assert.deepEqual(received[0].attachments, [{ type: "image", url: "https://cdn.ig/receipt.jpg" }]);
});

test("buildSystemPrompt incluye alias MP y packs sin filtrar nunca los links secretos", () => {
  const prompt = buildSystemPrompt({
    platform: "Instagram",
    sales: {
      enabled: true,
      mercadopago: "lucas.packs.mp",
      packs: [{ id: "p1", name: "Pack VIP", price: "$8000", url: "https://secreto.example/no-filtrar" }],
    },
  });

  assert.match(prompt, /lucas\.packs\.mp/);
  assert.match(prompt, /Pack VIP \(\$8000\)/);
  assert.match(prompt, /NUNCA digas que ya le mandaste el pack/);
  assert.doesNotMatch(prompt, /secreto\.example/);
});
