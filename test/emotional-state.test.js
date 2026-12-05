import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_EMOTION_STATE, normalizeEmotionState, applyTimeDecay, updateEmotionState, formatEmotionBlock } from "../src/emotional-state.js";
import { createEmotionStoreDocs } from "../src/adapters/emotions-docs.js";
import { buildSystemPrompt } from "../src/responder.js";

test("valores iniciales y normalización en 0–100", () => {
  const def = normalizeEmotionState();
  assert.equal(def.openness, 15);
  assert.equal(def.anger, 10);
  assert.equal(def.humor, 20);
  assert.equal(def.affection, 0);
  assert.equal(def.interest, 20);
  assert.equal(def.energy, 80);

  const clamped = normalizeEmotionState({ openness: 150, anger: -20, energy: "x" });
  assert.equal(clamped.openness, 100);
  assert.equal(clamped.anger, 0);
  assert.equal(clamped.energy, 80);
});

test("transiciones emocionales: insultos suben enojo, charla interesante sube apertura/interés y coqueteo prematuro frena", () => {
  const t0 = 1_000_000;
  // Mensaje genérico/aburrido baja interés
  const bored = updateEmotionState(DEFAULT_EMOTION_STATE, "hola", { nowMs: t0 });
  assert.ok(bored.interest < DEFAULT_EMOTION_STATE.interest);

  // Coqueteo con poca apertura (< 25) NO sube afecto y sube un poco fastidio
  const earlyFlirt = updateEmotionState(DEFAULT_EMOTION_STATE, "hola amor sos hermoso ❤️", { nowMs: t0 });
  assert.equal(earlyFlirt.affection, 0);
  assert.ok(earlyFlirt.anger > DEFAULT_EMOTION_STATE.anger);

  // Con apertura alta (>= 40), el coqueteo sí sube afecto
  const warm = updateEmotionState({ ...DEFAULT_EMOTION_STATE, openness: 55 }, "te extraño amor ❤️", { nowMs: t0 });
  assert.ok(warm.affection > 0);

  // Insulto dispara enojo y baja confianza
  const mad = updateEmotionState({ ...DEFAULT_EMOTION_STATE, openness: 50 }, "callate bobo inútil", { nowMs: t0 });
  assert.ok(mad.anger >= 35);
  assert.ok(mad.openness < 50);

  // Ráfaga de spam drena energía más rápido
  const spam = updateEmotionState(DEFAULT_EMOTION_STATE, "che", { nowMs: t0, msgCount: 6 });
  assert.ok(spam.energy <= DEFAULT_EMOTION_STATE.energy - 10);
  assert.ok(spam.anger > DEFAULT_EMOTION_STATE.anger);
});

test("applyTimeDecay recupera energía y enfría enojo con las horas, conservando confianza y afecto", () => {
  const t0 = 1_000_000;
  const tiredMad = { openness: 75, anger: 60, humor: 65, affection: 55, interest: 40, energy: 20, updatedAt: t0 };
  const later = applyTimeDecay(tiredMad, t0 + 4 * 60 * 60 * 1000);
  assert.ok(later.energy > 50);
  assert.ok(later.anger < 30);
  assert.equal(later.openness, 75);
  assert.equal(later.affection, 55);
});

test("formatEmotionBlock traduce franjas al system prompt", () => {
  const lowBlock = formatEmotionBlock(DEFAULT_EMOTION_STATE);
  assert.match(lowBlock, /Apertura\/Confianza: 15\/100/);
  assert.match(lowBlock, /Apertura baja/);
  assert.match(lowBlock, /cero filtro romántico/);

  const angryBlock = formatEmotionBlock({ ...DEFAULT_EMOTION_STATE, anger: 90, energy: 15 });
  assert.match(angryBlock, /Enojo al límite/);
  assert.match(angryBlock, /\[IGNORE_USER\]/);
  assert.match(angryBlock, /batería social muy baja/);

  const prompt = buildSystemPrompt({ history: [{ role: "user", content: "hola" }], emotionState: DEFAULT_EMOTION_STATE });
  assert.match(prompt, /Estado emocional actual con esta persona/);
});

test("createEmotionStoreDocs persiste y reinicia estado por contacto aislado", () => {
  const mem = new Map();
  const docs = {
    read: (ns, key, fb) => (mem.has(`${ns}/${key}`) ? mem.get(`${ns}/${key}`) : fb),
    write: (ns, key, val) => mem.set(`${ns}/${key}`, val),
  };
  const store = createEmotionStoreDocs(docs, "wa:emotions");
  assert.equal(store.get("5491100000001").openness, 15);
  store.patch("5491100000001", { openness: 80, affection: 65 }, 5000);
  assert.equal(store.get("5491100000001", 5000).openness, 80);
  assert.equal(store.get("5491100000001", 5000).affection, 65);
  assert.equal(store.get("5491199999999", 5000).openness, 15);
  store.reset("5491100000001", 6000);
  assert.equal(store.get("5491100000001", 6000).openness, 15);
  assert.equal(store.get("5491100000001", 6000).affection, 0);
});
