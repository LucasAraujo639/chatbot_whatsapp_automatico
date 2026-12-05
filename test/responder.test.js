import test from "node:test";
import assert from "node:assert/strict";
import { respond, buildSystemPrompt, pickLengthHint, normalizeReplyStyle } from "../src/responder.js";
import { buildLexicon } from "../src/lexicon.js";

const lexicon = buildLexicon(["hola amor", "hola amor", "buenas noches negrita", "buenas noches negrita", "que haces", "que haces"]);
const corpus = [{ them: ["buenas noches"], me: ["buenas noches negrita"] }, { them: ["buenas noches amor"], me: ["descansa amor"] }];
const history = [{ role: "user", content: "hola" }];

const makeDeps = (outputs, guard = { enabled: true, maxRetries: 2 }) => {
  const calls = [];
  return {
    calls,
    getConfig: () => ({ provider: {}, guard }),
    load: () => ({ about: "", profile: null, corpus, lexicon }),
    random: () => 0.5,
    chat: async (_p, _s, messages) => { calls.push(messages); return outputs.shift(); },
  };
};

test("respuesta con vocabulario propio pasa sin reintentos", async () => {
  const d = makeDeps(["hola amor"]);
  const r = await respond(history, {}, d);
  assert.equal(d.calls.length, 1);
  assert.deepEqual(r.parts.map((p) => p.text), ["hola amor"]);
  assert.equal(r.blocked, null);
});

test("palabra inventada: reintenta con corrección y se queda con la limpia", async () => {
  const d = makeDeps(["Holuu amor", "hola amor"]);
  const r = await respond(history, {}, d);
  assert.equal(d.calls.length, 2);
  assert.match(d.calls[1].at(-1).content, /holuu/);
  assert.deepEqual(r.notes, ["Corregí: holuu"]);
  assert.equal(r.parts[0].text, "hola amor");
});

test("si persiste tras los reintentos devuelve blocked y no manda nada", async () => {
  const d = makeDeps(["Holuu", "Holuu", "Holuu"]);
  const r = await respond(history, {}, d);
  assert.equal(d.calls.length, 3);
  assert.deepEqual(r.blocked, ["holuu"]);
  assert.deepEqual(r.parts, []);
});

test("guard desactivado no controla nada", async () => {
  const d = makeDeps(["Holuu"], { enabled: false, maxRetries: 2 });
  const r = await respond(history, {}, d);
  assert.equal(r.parts[0].text, "Holuu");
});

test("el prompt incluye tus saludos reales y reglas anti-invento", () => {
  const p = buildSystemPrompt({ about: "Nombre: Lucas", corpus, lexicon, history: [{ role: "user", content: "Buenas noches" }], rng: () => 0.5 });
  assert.match(p, /buenas noches negrita/);
  assert.match(p, /Situación detectada/);
  assert.match(p, /Prohibido introducir temas/);
  assert.match(p, /Vocabulario real/);
});

test("saludo: no repite la respuesta que el bot ya usó", () => {
  const h = [{ role: "user", content: "Buenas noches" }, { role: "assistant", content: "buenas noches negrita" }, { role: "user", content: "Buenas noches" }];
  const section = buildSystemPrompt({ corpus, lexicon, history: h, rng: () => 0.5 }).split("Situación detectada")[1].split("Respondé con una")[0];
  assert.doesNotMatch(section, /buenas noches negrita/);
});

test("el prompt pide la cantidad de mensajes elegida dentro del rango", () => {
  assert.match(buildSystemPrompt({ history, burstTarget: 3 }), /hasta 3 mensajes seguidos/);
  assert.match(buildSystemPrompt({ history, burstTarget: 3, burstMin: 2 }), /2 a 3 mensajes cortos seguidos/);
  assert.match(buildSystemPrompt({ history, burstTarget: 1 }), /UN solo mensaje/);
});

test("respond elige la cantidad con el rng y recorta lo que se pasa del máximo", async () => {
  const d = makeDeps(["hola\n---\namor\n---\nque haces\n---\nnada"]);
  d.getConfig = () => ({ provider: {}, guard: { enabled: false }, burst: { min: 2, max: 2 } });
  let prompt;
  d.chat = async (_p, system) => { prompt = system; return "hola\n---\namor\n---\nque haces\n---\nnada"; };
  const r = await respond(history, {}, d);
  assert.match(prompt, /hasta 2 mensajes/);
  assert.deepEqual(r.parts.map((p) => p.text), ["hola", "amor que haces nada"]);
});

test("el prompt aclara que de los ejemplos se copia el estilo, no el contenido", () => {
  const p = buildSystemPrompt({ corpus, lexicon, history: [{ role: "user", content: "Buenas noches" }], rng: () => 0.5 });
  assert.match(p, /copiá solo el tono y la forma/i);
  assert.match(p, /Nunca copies de los ejemplos hechos, personas, días, horarios/);
});

test("no se despide si el contacto no dijo que se va", async () => {
  const h = [{ role: "user", content: "Perdón amor, tengo que ganar plata jaja" }];
  const prompt = buildSystemPrompt({ history: h });
  assert.match(prompt, /prohibido despedirte/);
  const d = makeDeps(["jajaja\n---\nque descanses gorda\n---\nte amo"]);
  d.getConfig = () => ({ provider: {}, guard: { enabled: false }, burst: { min: 1, max: 5 } });
  const r = await respond(h, {}, d);
  assert.deepEqual(r.parts.map((p) => p.text), ["jajaja", "te amo"]);
});

test("si el contacto se va a dormir, la despedida está permitida", async () => {
  const h = [{ role: "user", content: "me voy a dormir amor" }];
  assert.doesNotMatch(buildSystemPrompt({ history: h }), /prohibido despedirte/);
  const d = makeDeps(["que descanses gorda"]);
  d.getConfig = () => ({ provider: {}, guard: { enabled: false }, burst: { min: 1, max: 5 } });
  const r = await respond(h, {}, d);
  assert.deepEqual(r.parts.map((p) => p.text), ["que descanses gorda"]);
});

test("el nombre del dueño sale de la config, si no del chat entrenado, si no uno genérico", async () => {
  const { ownerNameOf, DEFAULT_OWNER_NAME } = await import("../src/config.js");
  assert.equal(ownerNameOf({ ownerName: " Ana " }, { me: "Lucas" }), "Ana");
  assert.equal(ownerNameOf({ ownerName: "" }, { me: "Lucas" }), "Lucas");
  assert.equal(ownerNameOf({}, null), DEFAULT_OWNER_NAME);
  const p = buildSystemPrompt({ name: "Ana", history });
  assert.match(p, /^Sos Ana respondiendo/);
  assert.doesNotMatch(p, /Lucas/);
});

test("respond usa el nombre configurado en el prompt", async () => {
  const d = makeDeps(["hola"]);
  d.getConfig = () => ({ ownerName: "Ana", provider: {}, guard: { enabled: false }, burst: { min: 1, max: 1 } });
  let prompt;
  d.chat = async (_p, system) => { prompt = system; return "hola"; };
  await respond(history, {}, d);
  assert.match(prompt, /Sos Ana/);
});

test("el prompt incluye el bloque de hora y la regla de coherencia horaria", () => {
  const p = buildSystemPrompt({ history, timeContext: "Ahora son las 22:05 (noche) del domingo." });
  assert.match(p, /22:05 \(noche\)/);
  assert.match(p, /de noche no digas que te acabás de levantar/);
});

test("respond pide el estilo del contacto y el prompt incluye cómo le hablás", async () => {
  const asked = [];
  let system = "";
  const deps = {
    getConfig: () => ({ provider: {}, guard: { enabled: false } }),
    load: (contact) => { asked.push(contact); return { about: "", profile: null, corpus, lexicon, notes: "es mi jefe: formal y sin emojis", ownStyle: true }; },
    random: () => 0.5,
    chat: async (_p, s) => { system = s; return "hola"; },
  };
  await respond(history, { contact: "5491100000000" }, deps);
  assert.deepEqual(asked, ["5491100000000"]);
  assert.match(system, /Cómo le hablás a esta persona[^\n]*\nes mi jefe: formal y sin emojis/);
  assert.match(system, /charlas anteriores con ESTA persona/);
});

test("sin notas ni estilo propio el prompt no cambia", () => {
  const p = buildSystemPrompt({ corpus, lexicon, history });
  assert.doesNotMatch(p, /Cómo le hablás a esta persona/);
  assert.doesNotMatch(p, /ESTA persona/);
});

test("en un grupo el prompt aclara que hay varias personas", () => {
  assert.match(buildSystemPrompt({ corpus, lexicon, history, group: true }), /GRUPO de WhatsApp/);
  assert.doesNotMatch(buildSystemPrompt({ corpus, lexicon, history }), /GRUPO de WhatsApp/);
});

test("la regla 3 distingue datos importantes de detalles cotidianos como qué comiste", () => {
  const p = buildSystemPrompt({ history });
  assert.match(p, /Sobre datos importantes de tu vida \(estudio, facultad, trabajo, familia, salud, mudanzas, fechas, planes\)/);
  assert.match(p, /detalles cotidianos menores \(como qué comiste/);
  assert.match(p, /en vez de esquivar con "comí algo"/);
});

test("el prompt pide variar el largo y escribir cada mensaje en una sola línea sin saltos", () => {
  const shortHint = pickLengthHint(() => 0.1);
  const midHint = pickLengthHint(() => 0.5);
  const longHint = pickLengthHint(() => 0.9);
  assert.notEqual(shortHint, midHint);
  assert.notEqual(midHint, longHint);
  const p = buildSystemPrompt({ history, lengthHint: shortHint });
  assert.match(p, /variá el largo de tus respuestas/i);
  assert.match(p, /UNA sola línea, sin saltos de línea/);
  assert.match(p, /bien breve y al grano/);
});

test("replyStyle adapta el prompt entre informal, balanced y formal", async () => {
  assert.equal(normalizeReplyStyle("desconocido"), "informal");
  assert.match(buildSystemPrompt({ history, replyStyle: "informal" }), /CHAT INFORMAL/);
  assert.match(buildSystemPrompt({ history, replyStyle: "balanced" }), /EQUILIBRADO/);
  assert.match(buildSystemPrompt({ history, replyStyle: "formal" }), /FORMAL/);
  let system = "";
  const d = makeDeps(["Hola, todo bien."], { enabled: false });
  d.getConfig = () => ({ provider: {}, guard: { enabled: false }, replyStyle: "formal" });
  d.chat = async (_p, s) => { system = s; return "Hola, todo bien."; };
  await respond(history, {}, d);
  assert.match(system, /Estilo elegido: FORMAL/);
});

test("con varios mensajes entrantes pide analizar todo el bloque junto y citar solo cuando aclara", async () => {
  let system = "";
  const d = makeDeps(["holaa todo bien vos?"], { enabled: false });
  d.getConfig = () => ({ provider: {}, guard: { enabled: false }, burst: { min: 1, max: 3 } });
  d.random = () => 0; // sortea burst = 1: no obliga a responder 1-a-1 por cada mensaje entrante
  d.chat = async (_p, s) => { system = s; return "holaa todo bien vos?"; };
  const r = await respond([{ role: "user", content: "[1] hola\n[2] como estas" }], { incomingCount: 2 }, d);
  assert.match(system, /Leé todo ese bloque junto como una sola idea/);
  assert.match(system, /NO respondas mecánicamente mensaje por mensaje/);
  assert.match(system, /UN solo mensaje/);
  assert.deepEqual(r.parts, [{ text: "holaa todo bien vos?", replyTo: null }]);
});

test("el prompt incluye reglas anti-IA y limpia rastros de formato al responder", async () => {
  const p = buildSystemPrompt({ history, replyStyle: "informal" });
  assert.match(p, /Soná 100% humano/);
  assert.match(p, /No repitas como loro/);
  assert.match(p, /NO le creas ciegamente/);
  const d = makeDeps(['"**jaja** sí — re bien."'], { enabled: false });
  d.getConfig = () => ({ provider: {}, guard: { enabled: false }, replyStyle: "informal" });
  const r = await respond(history, {}, d);
  assert.deepEqual(r.parts, [{ text: "jaja sí, re bien", replyTo: null }]);
});

test("si el modelo decide no responder con [NO_REPLY], devuelve skipped=true sin bloquear", async () => {
  const d = makeDeps(["[NO_REPLY]"], { enabled: true, maxRetries: 2 });
  const r = await respond(history, {}, d);
  assert.equal(r.skipped, true);
  assert.equal(r.blocked, null);
  assert.deepEqual(r.parts, []);
});

test("en chat informal los turnos súper cortos piden 1 a 4 palabras y 1 sola burbuja", async () => {
  let system = "";
  const d = makeDeps(["de una"], { enabled: false });
  d.getConfig = () => ({ provider: {}, guard: { enabled: false }, burst: { min: 1, max: 3 }, replyStyle: "informal" });
  const rolls = [0.9, 0.1]; // burst habría sido 3, pero lengthRoll=0.1 (súper corto) lo baja a 1
  d.random = () => rolls.shift() ?? 0.5;
  d.chat = async (_p, s) => { system = s; return "de una"; };
  const r = await respond(history, {}, d);
  assert.match(system, /SÚPER CORTO \(1 a 4 palabras/);
  assert.match(system, /Respondé con UN solo mensaje/);
  assert.deepEqual(r.parts, [{ text: "de una", replyTo: null }]);
});

test("detecta [IGNORE_USER], limpia la etiqueta del mensaje y devuelve ignoreUser=true", async () => {
  const p = buildSystemPrompt({ history });
  assert.match(p, /PERSONALIDAD, LÍMITES Y MANEJO DE TROLLS/);
  assert.match(p, /\[IGNORE_USER\]/);
  const d = makeDeps(["Listo, no tengo tiempo para boludeos. Chau [IGNORE_USER]"], { enabled: false });
  const r = await respond(history, {}, d);
  assert.equal(r.ignoreUser, true);
  assert.equal(r.blocked, null);
  assert.deepEqual(r.parts, [{ text: "Listo, no tengo tiempo para boludeos. Chau", replyTo: null }]);
});
