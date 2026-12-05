import test from "node:test";
import assert from "node:assert/strict";
import { localTime, localDateTime, dayPart, timeBlock, wrongGreeting, fixGreetings, greetingFor, formatHistoryForModel, todaySummaryBlock, conversationDayKey, splitHistoryByConversationDay, previousDayContextBlock, formatElapsed } from "../src/time-context.js";
import { respond, buildSystemPrompt } from "../src/responder.js";
import { buildLexicon } from "../src/lexicon.js";

// 2026-01-05 (lunes) a la hora UTC dada; Buenos Aires es UTC-3.
const at = (utcHour, min = 0) => Date.UTC(2026, 0, 5, utcHour, min);
const TZ = "America/Argentina/Buenos_Aires";

test("localTime respeta la zona horaria", () => {
  assert.deepEqual(localTime(at(4, 10), TZ), { hour: 1, minute: 10, weekday: 1 });
  assert.equal(localTime(at(15), TZ).hour, 12);
  assert.equal(localTime(at(15), "Zona/Invalida").hour, 12); // cae al default
});

test("dayPart", () => {
  assert.equal(dayPart(1), "madrugada");
  assert.equal(dayPart(9), "mañana");
  assert.equal(dayPart(12), "mediodía");
  assert.equal(dayPart(17), "tarde");
  assert.equal(dayPart(22), "noche");
});

test("timeBlock avisa la hora y que es de madrugada", () => {
  const b = timeBlock(at(4, 10), TZ);
  assert.match(b, /01:10 \(madrugada\) del lunes/);
  assert.match(b, /facultad/);
  assert.doesNotMatch(timeBlock(at(15), TZ), /Es de madrugada/);
});

test("wrongGreeting detecta saludos fuera de hora", () => {
  assert.equal(wrongGreeting("buenas noches negrita", 12), "buenas noches");
  assert.equal(wrongGreeting("buen día amor", 22), "buen día");
  assert.equal(wrongGreeting("buenos días", 1), "buen día");
  assert.equal(wrongGreeting("buenas tardes", 9), "buenas tardes");
  assert.equal(wrongGreeting("buenas noches negrita", 23), null);
  assert.equal(wrongGreeting("buenas noches", 1), null);
  assert.equal(wrongGreeting("buen día", 8), null);
  assert.equal(wrongGreeting("hola amor", 12), null);
});

test("fixGreetings y greetingFor", () => {
  assert.equal(greetingFor(8), "buen día");
  assert.equal(greetingFor(16), "buenas tardes");
  assert.equal(greetingFor(23), "buenas noches");
  assert.equal(fixGreetings("Buenas noches negrita", 12), "buenas tardes negrita");
  assert.equal(fixGreetings("buenas noches negrita", 23), "buenas noches negrita");
});

test("buildSystemPrompt incluye el bloque de hora antes de las reglas", () => {
  const p = buildSystemPrompt({ timeContext: "Ahora son las 01:10 (madrugada)" });
  assert.ok(p.indexOf("Ahora son las 01:10") < p.indexOf("REGLAS"));
});

const makeDeps = (outputs, nowMs) => {
  const calls = [];
  return {
    calls,
    now: () => nowMs,
    getConfig: () => ({ provider: {}, guard: { enabled: false }, timezone: TZ }),
    load: () => ({ about: "", profile: null, corpus: null, lexicon: null }),
    random: () => 0.5,
    chat: async (_p, system, messages) => { calls.push({ system, messages }); return outputs.shift(); },
  };
};

test("respond manda la hora al modelo", async () => {
  const d = makeDeps(["hola"], at(15));
  await respond([{ role: "user", content: "hola" }], {}, d);
  assert.match(d.calls[0].system, /12:00 \(mediodía\)/);
});

test("saludo fuera de hora: reintenta con corrección y usa el bueno", async () => {
  const d = makeDeps(["buenas noches negrita", "buenas tardes negrita"], at(15)); // 12:00
  const r = await respond([{ role: "user", content: "hola" }], {}, d);
  assert.equal(d.calls.length, 2);
  assert.match(d.calls[1].messages.at(-1).content, /buenas noches/);
  assert.equal(r.parts[0].text, "buenas tardes negrita");
});

test("si el modelo insiste con el saludo, se corrige sin bloquear", async () => {
  const d = makeDeps(["buenas noches negrita", "buenas noches negrita"], at(15)); // 12:00
  const r = await respond([{ role: "user", content: "hola" }], {}, d);
  assert.equal(r.blocked, null);
  assert.equal(r.parts[0].text, "buenas tardes negrita");
  assert.ok(r.notes.some((n) => /Cambié el saludo/.test(n)));
});

// ---- Más casos: límites, formatos y combinaciones ----

test("localTime: medianoche es hora 0 y el día cambia con la zona", () => {
  // 03:00 UTC del lunes = 00:00 del lunes en Buenos Aires
  assert.equal(localTime(at(3), TZ).hour, 0);
  // 02:00 UTC del lunes = 23:00 del domingo en Buenos Aires
  assert.deepEqual(localTime(at(2), TZ), { hour: 23, minute: 0, weekday: 0 });
});

test("localTime: sin zona usa la de Buenos Aires", () => {
  assert.equal(localTime(at(15)).hour, 12);
  assert.equal(localTime(at(15), undefined).hour, 12);
});

test("dayPart: límites exactos", () => {
  assert.equal(dayPart(0), "madrugada");
  assert.equal(dayPart(5), "madrugada");
  assert.equal(dayPart(6), "mañana");
  assert.equal(dayPart(11), "mañana");
  assert.equal(dayPart(13), "mediodía");
  assert.equal(dayPart(14), "tarde");
  assert.equal(dayPart(19), "tarde");
  assert.equal(dayPart(20), "noche");
  assert.equal(dayPart(23), "noche");
});

test("wrongGreeting: límites de cada franja", () => {
  assert.equal(wrongGreeting("buen día", 4), "buen día");
  assert.equal(wrongGreeting("buen día", 5), null);
  assert.equal(wrongGreeting("buen día", 13), null);
  assert.equal(wrongGreeting("buen día", 14), "buen día");
  assert.equal(wrongGreeting("buenas tardes", 11), "buenas tardes");
  assert.equal(wrongGreeting("buenas tardes", 12), null);
  assert.equal(wrongGreeting("buenas tardes", 20), null);
  assert.equal(wrongGreeting("buenas tardes", 21), "buenas tardes");
  assert.equal(wrongGreeting("buenas noches", 18), "buenas noches");
  assert.equal(wrongGreeting("buenas noches", 19), null);
  assert.equal(wrongGreeting("buenas noches", 5), null);
  assert.equal(wrongGreeting("buenas noches", 6), "buenas noches");
});

test("wrongGreeting: mayúsculas, sin tilde y plurales", () => {
  assert.equal(wrongGreeting("BUEN DIA amor", 22), "buen día");
  assert.equal(wrongGreeting("Buenos Días", 22), "buen día");
  assert.equal(wrongGreeting("buenas noche", 12), "buenas noches");
});

test("wrongGreeting: palabras parecidas no cuentan como saludo", () => {
  assert.equal(wrongGreeting("tengo un buen diario", 22), null);
  assert.equal(wrongGreeting("", 12), null);
});

test("fixGreetings: conserva el resto del texto y arregla varios saludos", () => {
  assert.equal(fixGreetings("buenas noches amor, buenas noches", 9), "buen día amor, buen día");
  assert.equal(fixGreetings("hola amor", 9), "hola amor");
});

test("respond: sin saludo fuera de hora hace una sola llamada", async () => {
  const d = makeDeps(["buenas tardes negrita"], at(15));
  await respond([{ role: "user", content: "hola" }], {}, d);
  assert.equal(d.calls.length, 1);
});

test("respond: solo se corrige el mensaje de la ráfaga con el saludo malo", async () => {
  const out = "buenas noches\n---\nque haces";
  const d = makeDeps([out, out], at(15)); // 12:00
  d.getConfig = () => ({ provider: {}, guard: { enabled: false }, timezone: TZ, burst: { min: 2, max: 2 } });
  const r = await respond([{ role: "user", content: "hola" }], {}, d);
  assert.deepEqual(r.parts.map((p) => p.text), ["buenas tardes", "que haces"]);
});

test("respond: usa la zona horaria de la config", async () => {
  const d = makeDeps(["hola"], at(15)); // 12:00 en Buenos Aires, 17:00 en Madrid (enero)
  d.getConfig = () => ({ provider: {}, guard: { enabled: false }, timezone: "Europe/Madrid" });
  await respond([{ role: "user", content: "hola" }], {}, d);
  assert.match(d.calls[0].system, /16:00 \(tarde\)/);
});

test("respond: saludo malo y palabra ajena juntos se corrigen en una sola vuelta", async () => {
  const lexicon = buildLexicon(["hola amor", "hola amor", "buenas tardes", "buenas tardes"]);
  const d = makeDeps(["buenas noches holuu", "buenas tardes amor"], at(15));
  d.getConfig = () => ({ provider: {}, guard: { enabled: true, maxRetries: 2 }, timezone: TZ });
  d.load = () => ({ about: "", profile: null, corpus: null, lexicon });
  const r = await respond([{ role: "user", content: "hola" }], {}, d);
  assert.equal(d.calls.length, 2);
  const correction = d.calls[1].messages.at(-1).content;
  assert.match(correction, /holuu/);
  assert.match(correction, /buenas noches/);
  assert.equal(r.parts[0].text, "buenas tardes amor");
});

test("respond: el control de saludos no gasta los reintentos de palabras ajenas", async () => {
  const lexicon = buildLexicon(["hola amor", "hola amor"]);
  const d = makeDeps(["holuu"], at(15));
  d.getConfig = () => ({ provider: {}, guard: { enabled: true, maxRetries: 0 }, timezone: TZ });
  d.load = () => ({ about: "", profile: null, corpus: null, lexicon });
  const r = await respond([{ role: "user", content: "hola" }], {}, d);
  assert.equal(d.calls.length, 1); // maxRetries 0 = sin reintentos
  assert.deepEqual(r.blocked, ["holuu"]);
});

test("respond: también corrige el saludo de un seguimiento de madrugada", async () => {
  const d = makeDeps(["buen día amor", "buen día amor"], at(5)); // 02:00
  const r = await respond([{ role: "assistant", content: "hola" }], { followUp: { attempt: 0, minutesSilent: 20 } }, d);
  assert.equal(r.parts[0].text, "buenas noches amor");
});

test("timeBlock y localDateTime incluyen fecha completa y claves calendario", () => {
  // 2026-12-04 13:05 UTC = viernes 04/12/2026 10:05 en Buenos Aires
  const fri = Date.UTC(2026, 11, 4, 13, 5);
  const dt = localDateTime(fri, TZ);
  assert.equal(dt.dateKey, "2026-12-04");
  assert.equal(dt.dateLabel, "04/12/2026");
  assert.equal(dt.timeLabel, "10:05");
  assert.equal(dt.dayName, "viernes");
  assert.match(timeBlock(fri, TZ), /10:05 \(mañana\) del viernes 04\/12\/2026/);
});

test("formatHistoryForModel anota cambios de día/hora en user, deja limpio assistant y respeta historiales sin ts", () => {
  const wed10 = Date.UTC(2026, 11, 2, 13, 0);  // mié 02/12/2026 10:00 AR
  const thu18 = Date.UTC(2026, 11, 3, 21, 30); // jue 03/12/2026 18:30 AR
  const fri09 = Date.UTC(2026, 11, 4, 12, 15); // vie 04/12/2026 09:15 AR
  const fri0920 = Date.UTC(2026, 11, 4, 12, 20); // 5 min después: mismo bloque
  const nowFri10 = Date.UTC(2026, 11, 4, 13, 5);

  const formatted = formatHistoryForModel([
    { role: "user", content: "comí milanesas", ts: wed10 },
    { role: "assistant", content: "qué rico a esta hora jaja", ts: wed10 + 60_000, manual: true },
    { role: "user", content: "mañana voy al super", ts: thu18 },
    { role: "user", content: "buen día", ts: fri09 },
    { role: "user", content: "cómo estás?", ts: fri0920 },
    { role: "user", content: "sin fecha" },
  ], nowFri10, TZ);

  assert.equal(formatted[0].content, "[Enviado: mié 02/12/2026 10:00]\ncomí milanesas");
  // assistant nunca lleva prefijo horario ni campos extra (`ts`, `manual`)
  assert.deepEqual(formatted[1], { role: "assistant", content: "qué rico a esta hora jaja" });
  assert.equal(formatted[2].content, "[Enviado: Ayer jue 03/12/2026 18:30]\nmañana voy al super");
  assert.equal(formatted[3].content, "[Enviado: Hoy 09:15, hace 50 min]\nbuen día");
  assert.equal(formatted[4].content, "cómo estás?"); // solo 5 min después: no ensucia cada línea
  assert.deepEqual(formatted[5], { role: "user", content: "sin fecha" });
});

test("todaySummaryBlock resume lo hablado hoy para no repetir preguntas en el mismo día", async () => {
  const wed10 = Date.UTC(2026, 11, 2, 13, 0);
  const fri09 = Date.UTC(2026, 11, 4, 12, 0);   // 09:00 AR
  const fri0902 = Date.UTC(2026, 11, 4, 12, 2); // 09:02 AR
  const fri13 = Date.UTC(2026, 11, 4, 16, 0);   // 13:00 AR

  const h = [
    { role: "user", content: "comí milanesas", ts: wed10 },
    { role: "user", content: "hola!", ts: fri09 },
    { role: "assistant", content: "hola amor qué hacés hoy?", ts: fri0902 },
    { role: "user", content: "acá almorzando", ts: fri13 },
  ];
  const summary = todaySummaryBlock(h, fri13, TZ);
  assert.match(summary, /Lo que ya hablaron HOY \(viernes 04\/12\/2026\)/);
  assert.match(summary, /\[09:02, hace 4 h\] Vos: hola amor qué hacés hoy\?/);
  assert.doesNotMatch(summary, /milanesas/); // fue el miércoles, no hoy
  assert.doesNotMatch(summary, /acá almorzando/); // es el mensaje entrante actual

  const d = makeDeps(["qué rico"], fri13);
  await respond(h, {}, d);
  assert.match(d.calls[0].system, /NO vuelvas a hacer preguntas que ya hiciste hoy/);
  assert.match(d.calls[0].system, /Nunca vuelvas a hacer en el mismo día una pregunta que ya hiciste hoy/);
});

test("conversationDayKey corta el día conversacional a las 05:00 AM y no a medianoche", () => {
  // Buenos Aires es UTC-3:
  const mon2330 = Date.UTC(2026, 0, 6, 2, 30); // lun 05/01 23:30 AR
  const tue0130 = Date.UTC(2026, 0, 6, 4, 30); // mar 06/01 01:30 AR
  const tue0459 = Date.UTC(2026, 0, 6, 7, 59); // mar 06/01 04:59 AR
  const tue0500 = Date.UTC(2026, 0, 6, 8, 0);  // mar 06/01 05:00 AR
  const tue1000 = Date.UTC(2026, 0, 6, 13, 0); // mar 06/01 10:00 AR

  assert.equal(conversationDayKey(mon2330, TZ), "2026-01-05");
  assert.equal(conversationDayKey(tue0130, TZ), "2026-01-05");
  assert.equal(conversationDayKey(tue0459, TZ), "2026-01-05");
  assert.equal(conversationDayKey(tue0500, TZ), "2026-01-06");
  assert.equal(conversationDayKey(tue1000, TZ), "2026-01-06");
});

test("splitHistoryByConversationDay: de madrugada mantiene el hilo; después de las 05:00 inicia hilo nuevo", () => {
  const mon2330 = Date.UTC(2026, 0, 6, 2, 30); // lun 23:30 AR
  const tue0130 = Date.UTC(2026, 0, 6, 4, 30); // mar 01:30 AR
  const tue0930 = Date.UTC(2026, 0, 6, 12, 30); // mar 09:30 AR

  const lateNight = [
    { role: "user", content: "me duele la panza", ts: mon2330 },
    { role: "user", content: "sigo despierto", ts: tue0130 },
  ];
  const sameThread = splitHistoryByConversationDay(lateNight, tue0130 + 60_000, TZ);
  assert.equal(sameThread.newDay, false);
  assert.equal(sameThread.current.length, 2);
  assert.equal(sameThread.previous.length, 0);

  const nextMorning = [...lateNight, { role: "user", content: "buen día", ts: tue0930 }];
  const split = splitHistoryByConversationDay(nextMorning, tue0930, TZ);
  assert.equal(split.newDay, true);
  assert.equal(split.previous.length, 2);
  assert.deepEqual(split.current.map((m) => m.content), ["buen día"]);

  // todaySummaryBlock tampoco mezcla mensajes de la 01:30 AM con el día nuevo a las 09:30 AM
  assert.equal(todaySummaryBlock(nextMorning, tue0930, TZ), "");
});

test("respond tras las 05:00 AM manda solo turnos del día nuevo y deja ayer como referencia cerrada", async () => {
  const mon2300 = Date.UTC(2026, 0, 6, 2, 0);   // lun 23:00 AR
  const mon2302 = Date.UTC(2026, 0, 6, 2, 2);   // lun 23:02 AR
  const tue0930 = Date.UTC(2026, 0, 6, 12, 30); // mar 09:30 AR

  const h = [
    { role: "user", content: "me duele mucho la panza, me voy a dormir", ts: mon2300 },
    { role: "assistant", content: "uhh que mal, descansá", ts: mon2302 },
    { role: "user", content: "buen día", ts: tue0930 },
  ];

  const lexicon = buildLexicon(["buen día", "buen día", "te sigue doliendo la", "te sigue doliendo la"]);
  const d = makeDeps(["buen día, te sigue doliendo la panza?"], tue0930);
  d.getConfig = () => ({ provider: {}, guard: { enabled: true, maxRetries: 1 }, timezone: TZ });
  d.load = () => ({ about: "", profile: null, corpus: null, lexicon });

  const r = await respond(h, {}, d);
  assert.equal(r.blocked, null);
  assert.equal(r.parts[0].text, "buen día, te sigue doliendo la panza?");
  // Al modelo le llega SOLO el turno del día nuevo, no el hilo cerrado de ayer
  assert.equal(d.calls[0].messages.length, 1);
  assert.match(d.calls[0].messages[0].content, /buen día/);
  // Y en el system prompt aparece ayer como referencia cerrada (para asuntos importantes como dolor de panza)
  assert.match(d.calls[0].system, /Contexto de la charla anterior \(antes de las 05:00 — hilo YA CERRADO/);
  assert.match(d.calls[0].system, /me duele mucho la panza/);

  // Cuando la charla del día nuevo ya avanzó (>6 mensajes), no hace falta repetir el bloque de ayer
  assert.equal(previousDayContextBlock(h.slice(0, 2), tue0930, TZ, { currentCount: 7 }), "");
});

test("timeBlock aclara que antes de la 01:00 AM es normal estar despierto y desde la 01:00 AM ya no", () => {
  const h23 = Date.UTC(2026, 11, 5, 2, 0);   // 23:00 AR
  const h0030 = Date.UTC(2026, 11, 5, 3, 30); // 00:30 AR
  const h0130 = Date.UTC(2026, 11, 5, 4, 30); // 01:30 AR
  assert.match(timeBlock(h23, TZ), /Antes de la 01:00 es horario normal para estar despierto/);
  assert.match(timeBlock(h0030, TZ), /Antes de la 01:00 es horario normal para estar despierto/);
  assert.doesNotMatch(timeBlock(h0130, TZ), /Antes de la 01:00 es horario normal para estar despierto/);
});

test("formatElapsed y el historial muestran explícitamente cuánto tiempo pasó para actividades previas", async () => {
  assert.equal(formatElapsed(5 * 60_000), "");
  assert.equal(formatElapsed(25 * 60_000), "hace 25 min");
  assert.equal(formatElapsed(90 * 60_000), "hace 1 h 30 min");
  assert.equal(formatElapsed(5 * 60 * 60_000), "hace 5 h");
  assert.equal(formatElapsed(26 * 60 * 60_000), "");

  const h18 = Date.UTC(2026, 11, 4, 21, 0); // 18:00 AR
  const h23 = Date.UTC(2026, 11, 5, 2, 0);  // 23:00 AR (5 h después)
  const h = [
    { role: "user", content: "me voy al gimnasio", ts: h18 },
    { role: "user", content: "hola", ts: h23 },
  ];
  const formatted = formatHistoryForModel(h, h23, TZ);
  assert.equal(formatted[0].content, "[Enviado: Hoy 18:00, hace 5 h]\nme voy al gimnasio");
  assert.equal(formatted[1].content, "[Enviado: Hoy 23:00]\nhola");
  const summary = todaySummaryBlock(h, h23, TZ);
  assert.match(summary, /\[18:00, hace 5 h\] Contacto: me voy al gimnasio/);
  const d = makeDeps(["holaa todo bien?"], h23);
  await respond(h, {}, d);
  assert.match(d.calls[0].system, /asumí que ya terminó y hablalo en pasado/);
});
