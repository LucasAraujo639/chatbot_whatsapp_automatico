import test from "node:test";
import assert from "node:assert/strict";
import { createGroupService, GATHER_MS } from "../src/group-chat.js";

const GROUP = "120363000000000001@g.us";
const MIN = 60_000;

// Núcleo de grupos con adaptadores en memoria: sin WhatsApp, sin disco, sin modelo y sin esperas reales.
function setup({ groups = {}, cfg = {}, reply = "jaja sí" } = {}) {
  let config = {
    dryRun: false, paused: false, ownerNumber: "5491199999999", typing: { minSec: 0, maxSec: 0 },
    sensitiveTopics: [{ id: "dinero", label: "Dinero", enabled: true, keywords: ["plata"] }],
    groups: { intervalMin: 10, list: [{ id: GROUP, name: "Amigos", enabled: true, paused: false }], ...groups },
    ...cfg,
  };
  let time = 1_000_000_000, nextId = 0;
  const timers = new Map();
  const sent = [], ownerNotes = [], respondCalls = [], store = {};
  const service = createGroupService({
    getConfig: () => config,
    updateConfig: (patch) => { config = { ...config, ...patch }; },
    history: { get: (id) => (store[id] ||= []), set: (id, m) => { store[id] = m; }, save: () => {} },
    messenger: {
      isConnected: () => true,
      showTyping: async () => {},
      send: async (address, text) => { sent.push({ address, text }); },
      notifyOwner: async (owner, text) => { ownerNotes.push(text); },
    },
    respond: async (history, opts) => { respondCalls.push({ history: structuredClone(history), opts }); return { parts: [{ text: reply, replyTo: null }], blocked: null }; },
    clock: { now: () => time, setTimer: (fn, ms) => { timers.set(++nextId, { fn, ms }); return nextId; }, clearTimer: (id) => timers.delete(id) },
  });
  return {
    service, sent, ownerNotes, respondCalls, store, timers,
    get config() { return config; },
    advance: (ms) => { time += ms; },
    nextDelay: () => [...timers.values()][0]?.ms,
    fire: async () => { const [[id, t]] = [...timers]; timers.delete(id); time += t.ms; await t.fn(); },
  };
}

const msg = (text, sender = "Juan", extra = {}) => ({ group: { id: GROUP }, address: GROUP, text, ref: { id: text }, id: text, fromOwner: false, senderName: sender, phones: [], ...extra });

test("grupo: junta lo que dijeron, lo manda con el nombre de cada uno y contesta una vez", async () => {
  const s = setup();
  s.service.receive(msg("hola gente"));
  s.service.receive(msg("qué hacen", "Ana"));
  assert.equal(s.timers.size, 1); // un solo turno pendiente
  assert.equal(s.nextDelay(), GATHER_MS); // grupo callado: espera un poco para juntar
  await s.fire();
  assert.equal(s.respondCalls.length, 1);
  assert.equal(s.respondCalls[0].history[0].content, "[1] Juan: hola gente\n[2] Ana: qué hacen");
  assert.deepEqual({ ...s.respondCalls[0].opts }, { incomingCount: 2, contact: GROUP, group: true });
  assert.deepEqual(s.sent, [{ address: GROUP, text: "jaja sí" }]);
});

test("grupo: después de hablar, el próximo mensaje espera hasta cumplir el intervalo", async () => {
  const s = setup();
  s.service.receive(msg("hola"));
  await s.fire();
  s.advance(MIN);
  s.service.receive(msg("y?"));
  assert.equal(s.nextDelay(), 10 * MIN - MIN); // faltan 9 de los 10 minutos
  await s.fire();
  assert.equal(s.respondCalls.length, 2);
});

test("grupo: si escribís vos, cuenta como el turno y el bot vuelve a esperar el intervalo", async () => {
  const s = setup();
  s.service.receive(msg("hola"));
  s.service.receive(msg("yo contesto", "", { fromOwner: true }));
  await s.fire(); // a los 20 s: todavía no pasaron 10 min desde tu mensaje
  assert.equal(s.respondCalls.length, 0);
  assert.equal(s.timers.size, 1);
  await s.fire();
  assert.equal(s.respondCalls.length, 1);
});

test("grupo: no responde si no está en la lista, está desactivado o en pausa", () => {
  for (const list of [[], [{ id: GROUP, enabled: false }], [{ id: GROUP, enabled: true, paused: true }]]) {
    const s = setup({ groups: { list } });
    s.service.receive(msg("hola"));
    if (list[0]?.enabled) assert.equal(s.timers.size, 1); else assert.equal(s.timers.size, 0);
  }
});

test("grupo: tema sensible pausa el grupo y avisa al dueño sin llamar al modelo", async () => {
  const s = setup();
  s.service.receive(msg("me prestan plata?"));
  await s.fire();
  assert.equal(s.respondCalls.length, 0);
  assert.equal(s.config.groups.list[0].paused, true);
  assert.match(s.ownerNotes[0], /Amigos/);
});

test("grupo: en dryRun no envía nada", async () => {
  const s = setup({ cfg: { dryRun: true } });
  s.service.receive(msg("hola"));
  await s.fire();
  assert.equal(s.respondCalls.length, 1);
  assert.equal(s.sent.length, 0);
});
