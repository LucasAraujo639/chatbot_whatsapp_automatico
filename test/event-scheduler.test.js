import test from "node:test";
import assert from "node:assert/strict";
import { parseLocalDateTime } from "../src/time-context.js";
import { reconcileExtractedEvents, createEventScheduler } from "../src/event-scheduler.js";
import { createMemoryDocStore } from "../src/adapters/doc-store.js";
import { createEventStoreDocs } from "../src/adapters/events-docs.js";
import { createChannelCore } from "../src/channel-core.js";
import { WINDOW_MS } from "../src/adapters/instagram.js";

const TZ = "America/Argentina/Buenos_Aires";

test("parseLocalDateTime convierte fecha/hora local a UTC ms respetando la zona horaria", () => {
  // 2026-12-04 16:00 en Buenos Aires (UTC-3) = 2026-12-04 19:00 UTC
  assert.equal(parseLocalDateTime("2026-12-04 16:00", TZ), Date.UTC(2026, 11, 4, 19, 0));
  // 2026-12-04 16:00 en Madrid (UTC+1 en diciembre) = 2026-12-04 15:00 UTC
  assert.equal(parseLocalDateTime("2026-12-04T16:00", "Europe/Madrid"), Date.UTC(2026, 11, 4, 15, 0));
  assert.equal(parseLocalDateTime("fecha-invalida", TZ), null);
});

test("reconcileExtractedEvents agenda un rato antes, actualiza horario y cancela si el contacto avisa", () => {
  const thu18 = Date.UTC(2026, 11, 3, 21, 0); // jue 03/12 18:00 AR
  const fri16 = Date.UTC(2026, 11, 4, 19, 0); // vie 04/12 16:00 AR

  const created = reconcileExtractedEvents({
    current: [],
    extracted: [{ eventAt: "2026-12-04 16:00", leadMinutes: 60, topic: "ir al supermercado" }],
    nowMs: thu18,
    timezone: TZ,
    random: () => 0.5, // jitter = 0 → exacto a las 15:00 AR
  });

  assert.equal(created.length, 1);
  assert.equal(created[0].status, "pending");
  assert.equal(created[0].eventAtMs, fri16);
  assert.equal(created[0].triggerAtMs, Date.UTC(2026, 11, 4, 18, 0)); // 15:00 AR

  // No duplica si el extractor lo vuelve a mencionar igual
  const dup = reconcileExtractedEvents({
    current: created,
    extracted: [{ eventAt: "2026-12-04 16:00", leadMinutes: 60, topic: "ir al supermercado" }],
    nowMs: thu18 + 60_000,
    timezone: TZ,
    random: () => 0.5,
  });
  assert.equal(dup.length, 1);

  // Cancela si el contacto dice que ya no va
  const cancelled = reconcileExtractedEvents({
    current: dup,
    extracted: [{ eventAt: "2026-12-04 16:00", topic: "ir al supermercado", cancelled: true }],
    nowMs: thu18 + 120_000,
    timezone: TZ,
    random: () => 0.5,
  });
  assert.equal(cancelled[0].status, "cancelled");
});

test("flujo completo WhatsApp (con reinicio en el medio): ayer dijo que hoy a las 16 va al super → a las 15 le pregunta", async () => {
  const docs = createMemoryDocStore();
  const CONTACT = "5491100000001";
  let nowMs = Date.UTC(2026, 11, 3, 21, 0); // jue 03/12/2026 18:00 AR
  let timerSeq = 0;
  const timers = new Map();
  const clock = {
    now: () => nowMs,
    random: () => 0.5,
    setTimer: (fn, ms) => { const id = ++timerSeq; timers.set(id, { fn, ms, target: nowMs + ms }); return id; },
    clearTimer: (id) => timers.delete(id),
  };

  let config = {
    dryRun: false,
    paused: false,
    timezone: TZ,
    debounceMinSec: 0,
    debounceMaxSec: 0,
    manualPauseMin: 30,
    typing: { minSec: 0, maxSec: 0 },
    guard: { enabled: true, maxRetries: 0 },
    burst: { min: 1, max: 1 },
    provider: { apiKey: "k", model: "m" },
    contacts: [{ number: CONTACT, name: "Mili", enabled: true, paused: false }],
    sensitiveTopics: [],
    followUp: { enabled: false, quietHours: { enabled: false } },
  };

  const sent = [];
  const llmPrompts = [];
  const chat = async (_p, system, messages) => {
    if (system.includes("extractor de memoria y agenda")) {
      return JSON.stringify({
        facts: [],
        episodes: [],
        ownerWeek: [],
        upcomingEvents: [{ eventAt: "2026-12-04 16:00", leadMinutes: 60, topic: "ir al supermercado" }],
      });
    }
    llmPrompts.push({ system, messages });
    const last = messages.at(-1)?.content ?? "";
    if (last.includes("[Instrucción interna") && last.includes("ir al supermercado")) {
      return "estas yendo al supermercado";
    }
    return "dale genial";
  };

  // Sesión 1 (jueves 03/12): el contacto cuenta su plan para mañana a las 16:00
  const wa1 = createChannelCore({ ns: "wa", docs, getConfig: () => config, updateConfig: (p) => Object.assign(config, p), chat, clock });
  docs.write("wa:style", "lexicon", { words: { dale: 5, genial: 5, estas: 5, yendo: 5, al: 5 }, top: ["dale"] });
  const conv1 = wa1.connectConversation({
    messenger: {
      isConnected: () => true,
      addressFor: (n) => `jid:${n}`,
      showTyping: async () => {},
      send: async (to, text) => sent.push({ to, text }),
      notifyOwner: async () => {},
    },
  });

  conv1.receive({ phones: [CONTACT], address: `jid:${CONTACT}`, text: "mañana a las 4 de la tarde voy al supermercado", ref: "m1", id: "m1", fromOwner: false, senderLabel: CONTACT });
  // Dispara el debounce del mensaje entrante
  const [[debId, debTimer]] = [...timers];
  timers.delete(debId);
  await debTimer.fn();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, "dale genial");

  // Dispara el idle timer del extractor en segundo plano
  const [[idleId, idleTimer]] = [...timers];
  timers.delete(idleId);
  idleTimer.fn();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(wa1.eventsStore.get(CONTACT).length, 1);
  assert.equal(wa1.eventsStore.get(CONTACT)[0].status, "pending");

  // Simulamos un reinicio completo del proceso antes del viernes 04/12
  wa1.stopCore();
  timers.clear();

  const wa2 = createChannelCore({ ns: "wa", docs, getConfig: () => config, updateConfig: (p) => Object.assign(config, p), chat, clock });
  wa2.connectConversation({
    messenger: {
      isConnected: () => true,
      addressFor: (n) => `jid:${n}`,
      showTyping: async () => {},
      send: async (to, text) => sent.push({ to, text }),
      notifyOwner: async () => {},
    },
  });

  // Al hidratar desde `wa:events`, el timer de las 15:00 del 04/12 se rearma solo
  assert.equal(timers.size, 1);
  nowMs = Date.UTC(2026, 11, 4, 18, 0); // vie 04/12/2026 15:00 AR
  const [[evTimerId, evTimer]] = [...timers];
  timers.delete(evTimerId);
  await evTimer.fn();

  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], { to: `jid:${CONTACT}`, text: "estas yendo al supermercado" });
  assert.equal(wa2.eventsStore.get(CONTACT)[0].status, "sent");
  assert.match(llmPrompts.at(-1).messages.at(-1).content, /hoy a las 16:00 iba a "ir al supermercado"/);
  assert.match(llmPrompts.at(-1).messages.at(-1).content, /ahora son las 15:00/);
  wa2.stopCore();
});

test("Instagram aislado de WhatsApp y ventana de 24 h: si pasaron >24 h difiere sin error y lo retoma cuando el usuario vuelve a escribir", async () => {
  const docs = createMemoryDocStore();
  const IG_USER = "ig_999";
  let nowMs = Date.UTC(2026, 11, 3, 13, 0); // jue 03/12/2026 10:00 AR (30 h antes de las 16:00 del viernes!)
  let timerSeq = 0;
  const timers = new Map();
  const clock = {
    now: () => nowMs,
    random: () => 0.5,
    setTimer: (fn, ms) => { const id = ++timerSeq; timers.set(id, { fn, ms }); return id; },
    clearTimer: (id) => timers.delete(id),
  };

  let igCfg = {
    platformName: "Instagram",
    dryRun: false,
    paused: false,
    timezone: TZ,
    debounceMinSec: 0,
    debounceMaxSec: 0,
    manualPauseMin: 30,
    typing: { minSec: 0, maxSec: 0 },
    guard: { enabled: false },
    burst: { min: 1, max: 1 },
    provider: { apiKey: "k", model: "m" },
    contacts: [{ number: IG_USER, name: "Sofi", enabled: true, paused: false }],
    sensitiveTopics: [],
    followUp: { enabled: false, quietHours: { enabled: false } },
  };

  const sent = [];
  const prompts = [];
  const chat = async (_p, system) => {
    prompts.push(system);
    return "hola todo bien";
  };

  const ig = createChannelCore({ ns: "ig", docs, getConfig: () => igCfg, updateConfig: (p) => Object.assign(igCfg, p), chat, clock });
  const conv = ig.connectConversation({
    messenger: {
      windowMs: WINDOW_MS,
      isConnected: () => true,
      canInitiate: () => nowMs - Date.UTC(2026, 11, 3, 13, 0) < WINDOW_MS,
      addressFor: (x) => x,
      showTyping: async () => {},
      send: async (to, text) => sent.push({ to, text }),
      notifyOwner: async () => {},
    },
    findContact: (contacts, ids) => contacts.find((c) => ids.includes(c.number)),
  });

  // Mensaje del jueves 10:00 AM
  conv.receive({ phones: [IG_USER], address: IG_USER, text: "mañana a las 16 voy al supermercado", ref: "m1", id: "m1", fromOwner: false, senderLabel: "@sofi" });
  const [[dId, dT]] = [...timers];
  timers.delete(dId);
  await dT.fn();
  assert.equal(sent.length, 1);

  // Agendamos el evento para el viernes 16:00 (disparo viernes 15:00 = +29 h desde el último DM → fuera de ventana de 24 h)
  timers.clear();
  conv.events.upsertExtracted(IG_USER, [{ eventAt: "2026-12-04 16:00", leadMinutes: 60, topic: "ir al supermercado" }], nowMs, TZ);
  assert.equal(timers.size, 1);

  nowMs = Date.UTC(2026, 11, 4, 18, 0); // vie 15:00 AR (+29 h)
  const [[evId, evT]] = [...timers];
  timers.delete(evId);
  await evT.fn();

  // No intentó enviar fuera de la ventana de 24 h y lo dejó como `deferred`
  assert.equal(sent.length, 1);
  assert.equal(ig.eventsStore.get(IG_USER)[0].status, "deferred");

  // A las 18:00 del viernes la persona vuelve a escribir: el prompt le recuerda preguntar cómo le fue y cierra el `deferred`
  nowMs = Date.UTC(2026, 11, 4, 21, 0);
  conv.receive({ phones: [IG_USER], address: IG_USER, text: "volví a casa recién!", ref: "m2", id: "m2", fromOwner: false, senderLabel: "@sofi" });
  const [[d2Id, d2T]] = [...timers];
  timers.delete(d2Id);
  await d2T.fn();

  assert.match(prompts.at(-1), /Planes recientes de los que no llegaste a preguntarle antes[\s\S]*ir al supermercado/);
  assert.equal(ig.eventsStore.get(IG_USER)[0].status, "resolved");
  ig.stopCore();
});

test("createEventScheduler pospone si cae en horario silencioso antes del evento", async () => {
  const docs = createMemoryDocStore();
  const store = createEventStoreDocs(docs, "wa:events");
  const timers = [];
  // Local machine Date: usamos una hora dentro de quietHours 00:00..08:00
  const base = new Date(2026, 11, 4, 7, 0, 0, 0).getTime();  // 07:00 local
  const evMs = new Date(2026, 11, 4, 10, 0, 0, 0).getTime(); // evento 10:00 local
  store.set("c1", [{ id: "e1", topic: "turno médico", eventAt: "2026-12-04 10:00", eventAtMs: evMs, triggerAtMs: base, status: "pending" }]);

  let sentCount = 0;
  let nowMs = base;
  const sched = createEventScheduler({
    store,
    getConfig: () => ({ followUp: { quietHours: { enabled: true, from: "00:00", to: "08:00" } } }),
    canSend: () => true,
    send: async () => { sentCount++; },
    now: () => nowMs,
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => {},
  });

  sched.hydrate();
  assert.equal(timers.length, 1);
  await timers[0].fn(); // 07:00 → quiet hour: reprograma para las 08:00 (60 min)
  assert.equal(sentCount, 0);
  assert.equal(timers.at(-1).ms, 60 * 60_000);

  nowMs = new Date(2026, 11, 4, 8, 0, 0, 0).getTime();
  await timers.at(-1).fn();
  assert.equal(sentCount, 1);
  assert.equal(store.get("c1")[0].status, "sent");
});
