import test from "node:test";
import assert from "node:assert/strict";
import { parsePersona, formatPersona } from "../src/persona.js";
import { normalizeFacts, normalizeEpisodes, extractContactMemory, extractTemporalSnapshot, createMemoryUpdater } from "../src/contact-memory.js";
import { createMemoryDocStore } from "../src/adapters/doc-store.js";
import { createStyleRegistry } from "../src/adapters/style-docs.js";
import { buildSystemPrompt, respond } from "../src/responder.js";

test("parsePersona y formatPersona hacen round-trip y conservan texto libre en extra", () => {
  const input = [
    "- Ciudad / barrio: Buenos Aires, Palermo",
    "- Gustos y hobbies: Fútbol, hincha de Boca",
    "- Qué no me gusta: Salir a boliches",
    "- Personalidad: Relajada, irónica",
    "- Límites: Nunca paso dirección ni coordino encuentros",
    "",
    "Tengo un gato llamado Milo.",
  ].join("\n");

  const parsed = parsePersona(input);
  assert.equal(parsed.location, "Buenos Aires, Palermo");
  assert.equal(parsed.likes, "Fútbol, hincha de Boca");
  assert.equal(parsed.dislikes, "Salir a boliches");
  assert.equal(parsed.personality, "Relajada, irónica");
  assert.equal(parsed.boundaries, "Nunca paso dirección ni coordino encuentros");
  assert.equal(parsed.extra, "Tengo un gato llamado Milo.");

  const formatted = formatPersona(parsed);
  assert.equal(formatted, input);

  // Compatibilidad con fichas guardadas antes de separar "Personalidad y límites" o renombrar "Ocupación / estudio"
  const legacy = parsePersona("- Ocupación / estudio: Estudio sistemas\n- Personalidad y límites: Relajada, no paso dirección");
  assert.equal(legacy.occupation, "Estudio sistemas");
  assert.equal(legacy.personality, "Relajada, no paso dirección");
  assert.equal(legacy.extra, "");

  // Campos de datos importantes de vida (trabajo/estudio, familia, salud, mudanzas, fechas, planes)
  const lifeInput = [
    "- Trabajo / estudio: Trabajo remoto y estudio diseño",
    "- Familia: Vivo con mis viejos",
    "- Salud: Alérgico al polen",
    "- Mudanzas: Me mudé a Palermo hace 6 meses",
    "- Fechas importantes: Cumplo el 15 de agosto",
    "- Planes: Viajo a la costa en verano",
  ].join("\n");
  const lifeParsed = parsePersona(lifeInput);
  assert.equal(lifeParsed.occupation, "Trabajo remoto y estudio diseño");
  assert.equal(lifeParsed.family, "Vivo con mis viejos");
  assert.equal(lifeParsed.health, "Alérgico al polen");
  assert.equal(lifeParsed.moves, "Me mudé a Palermo hace 6 meses");
  assert.equal(lifeParsed.dates, "Cumplo el 15 de agosto");
  assert.equal(lifeParsed.plans, "Viajo a la costa en verano");
  assert.equal(formatPersona(lifeParsed), lifeInput);
});

test("normalizeFacts limpia viñetas, deduplica, ignora NINGUNO y respeta el tope", () => {
  assert.deepEqual(normalizeFacts("- Vive en Córdoba\n* vive en córdoba\n2. Hincha de Boca\n- NINGUNO\n"), [
    "Vive en Córdoba",
    "Hincha de Boca",
  ]);
  const many = Array.from({ length: 30 }, (_, i) => `Dato número ${i + 1}`);
  assert.equal(normalizeFacts(many).length, 20);
});

test("createMemoryUpdater actualiza memoria en segundo plano cada N turnos", async () => {
  let saved = ["Vive en Rosario"];
  let calls = 0;
  const updater = createMemoryUpdater({
    readMemory: () => saved,
    writeMemory: (_id, facts) => { saved = facts; },
    getConfig: () => ({ provider: { apiKey: "k", model: "m" } }),
    chat: async () => {
      calls++;
      return "- Vive en Rosario\n- Hincha de Boca\n- Trabaja de noche";
    },
    every: 2,
  });

  const hist = [{ role: "user", content: "soy de boca y laburo de noche" }, { role: "assistant", content: "qué bueno" }];
  updater.onTurn("c1", hist); // turno 1: no corre
  assert.equal(calls, 0);

  updater.onTurn("c1", hist); // turno 2: corre en background
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 1);
  assert.deepEqual(saved, ["Vive en Rosario", "Hincha de Boca", "Trabaja de noche"]);
});

test("extractContactMemory devuelve hechos limpios del modelo", async () => {
  const facts = await extractContactMemory({
    currentFacts: ["Vive en Córdoba"],
    history: [{ role: "user", content: "me llamo Mati y juego al fútbol los jueves" }],
    provider: { model: "m" },
    chat: async () => "- Vive en Córdoba\n- Se llama Mati\n- Juega al fútbol los jueves",
  });
  assert.deepEqual(facts, ["Vive en Córdoba", "Se llama Mati", "Juega al fútbol los jueves"]);
});

test("buildSystemPrompt inyecta memoria del contacto y respond permite sus palabras en el guard", async () => {
  const prompt = buildSystemPrompt({
    platform: "Instagram",
    about: "- Ciudad / barrio: Buenos Aires",
    memory: ["Vive en Mendoza", "Hincha de River"],
  });
  assert.match(prompt, /Lo que recordás de esta persona/);
  assert.match(prompt, /- Vive en Mendoza/);
  assert.match(prompt, /- Hincha de River/);

  // Las palabras de la memoria ("mendoza") no deben ser bloqueadas por el guard
  const res = await respond([{ role: "user", content: "hola" }], { contact: "c1" }, {
    getConfig: () => ({ platformName: "Instagram", guard: { enabled: true, maxRetries: 1 }, burst: { min: 1, max: 1 }, provider: {} }),
    load: () => ({
      about: "",
      notes: "",
      memory: ["Vive en Mendoza"],
      lexicon: { words: { hola: 5, todo: 5, bien: 5, por: 5 }, top: ["hola"] },
      allowlist: [],
    }),
    chat: async () => "hola todo bien por mendoza",
  });
  assert.equal(res.blocked, null);
  assert.equal(res.parts[0].text, "hola todo bien por mendoza");
});

test("memoria episódica: guarda milanesas a las 10am del 02-12-2026, la recuerda el 04-12-2026 y vence tras TTL", async () => {
  const wed10 = Date.UTC(2026, 11, 2, 13, 0); // 2026-12-02 10:00 AR
  const fri10 = Date.UTC(2026, 11, 4, 13, 0); // 2026-12-04 10:00 AR

  const snap = await extractTemporalSnapshot({
    currentFacts: ["Vive en Caballito"],
    currentEpisodes: [],
    history: [{ role: "user", content: "recién comí milanesas", ts: wed10 }],
    nowMs: wed10,
    timezone: "America/Argentina/Buenos_Aires",
    provider: { model: "m" },
    chat: async () => JSON.stringify({
      facts: ["Vive en Caballito"],
      episodes: [{ date: "2026-12-02", time: "10:00", summary: "Comió milanesas a las 10 de la mañana", ttlDays: 14 }],
      ownerWeek: [],
      upcomingEvents: [],
    }),
  });

  assert.equal(snap.episodes.length, 1);
  assert.deepEqual(snap.episodes[0], {
    date: "2026-12-02",
    time: "10:00",
    summary: "Comió milanesas a las 10 de la mañana",
    expiresAt: "2026-12-16",
  });

  // El 04-12-2026 sigue vigente, entra en el prompt y "milanesas" pasa el guard léxico
  const docs = createMemoryDocStore();
  const waStyles = createStyleRegistry({ docs, ns: "wa:style" });
  const igStyles = createStyleRegistry({ docs, ns: "ig:style" });
  waStyles.writeEpisodes("54911", snap.episodes, "2026-12-02");
  assert.equal(igStyles.readEpisodes("54911", "2026-12-04").length, 0); // aislado por red

  const res = await respond([{ role: "user", content: "tengo hambre", ts: fri10 }], { contact: "54911" }, {
    now: () => fri10,
    getConfig: () => ({ timezone: "America/Argentina/Buenos_Aires", guard: { enabled: true, maxRetries: 0 }, burst: { min: 1, max: 1 }, provider: {} }),
    load: (id, dateKey) => ({
      ...waStyles.load(id, dateKey),
      lexicon: { words: { otra: 5, vez: 5 }, top: ["otra"] },
    }),
    chat: async (_p, system) => {
      assert.match(system, /\[02\/12\/2026 10:00\] Comió milanesas a las 10 de la mañana/);
      return "otra vez milanesas";
    },
  });
  assert.equal(res.blocked, null);
  assert.equal(res.parts[0].text, "otra vez milanesas");

  // Pasado el vencimiento (2026-12-20), se filtra solo
  assert.equal(waStyles.readEpisodes("54911", "2026-12-20").length, 0);
});

test("createMemoryUpdater también extrae tras idleMs aunque haya habido un solo turno", async () => {
  const docs = createMemoryDocStore();
  const styles = createStyleRegistry({ docs, ns: "wa:style" });
  const timers = [];
  const updater = createMemoryUpdater({
    readMemory: styles.readMemory,
    writeMemory: styles.writeMemory,
    readEpisodes: styles.readEpisodes,
    writeEpisodes: styles.writeEpisodes,
    getConfig: () => ({ provider: { apiKey: "k", model: "m" }, timezone: "America/Argentina/Buenos_Aires" }),
    chat: async () => JSON.stringify({
      facts: ["Se llama Sofi"],
      episodes: [{ date: "2026-12-04", time: "10:00", summary: "Rindió parcial de álgebra" }],
    }),
    every: 4,
    idleMs: 60_000,
    now: () => Date.UTC(2026, 11, 4, 13, 0),
    setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimer: () => {},
  });

  updater.onTurn("c1", [{ role: "user", content: "recién salgo de rendir álgebra" }]);
  assert.equal(timers.length, 1);
  timers[0].fn();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(styles.readMemory("c1"), ["Se llama Sofi"]);
  assert.equal(styles.readEpisodes("c1", "2026-12-04")[0].summary, "Rindió parcial de álgebra");
});

test("normalizeEpisodes deduplica y extractTemporalSnapshot degrada sin romper si el modelo responde texto plano", async () => {
  const eps = normalizeEpisodes([
    { date: "2026-12-02", summary: "Fue al cine", expiresAt: "2026-12-10" },
    { date: "2026-12-02", summary: "fue al cine", expiresAt: "2026-12-10" },
    { date: "2026-11-01", summary: "Viejo", expiresAt: "2026-11-15" },
  ], { nowDateKey: "2026-12-04" });
  assert.equal(eps.length, 1);

  const fallback = await extractTemporalSnapshot({
    currentFacts: [],
    currentEpisodes: eps,
    history: [{ role: "user", content: "vivo en lanús" }],
    nowMs: Date.UTC(2026, 11, 4, 13, 0),
    provider: {},
    chat: async () => "- Vive en Lanús",
  });
  assert.deepEqual(fallback.facts, ["Vive en Lanús"]);
  assert.equal(fallback.episodes.length, 1); // no perdió los episodios previos
});
