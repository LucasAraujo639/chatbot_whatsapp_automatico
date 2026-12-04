import test from "node:test";
import assert from "node:assert/strict";
import { normalizeOwnerWeek, mergeOwnerWeek, formatOwnerWeekBlock } from "../src/owner-context.js";
import { createMemoryDocStore } from "../src/adapters/doc-store.js";
import { createStyleRegistry } from "../src/adapters/style-docs.js";
import { extractTemporalSnapshot } from "../src/contact-memory.js";
import { buildSystemPrompt, respond } from "../src/responder.js";

test("normalizeOwnerWeek acepta texto multilínea u objetos, deduplica y vence a los 7 días", () => {
  const fromText = normalizeOwnerWeek("- Fui al gimnasio el lunes\n* Rindo examen el miércoles", { nowDateKey: "2026-12-01" });
  assert.equal(fromText.length, 2);
  assert.equal(fromText[0].source, "manual");
  assert.equal(fromText[0].expiresAt, "2026-12-08");

  // El 2026-12-04 sigue activo; el 2026-12-10 ya venció
  assert.equal(normalizeOwnerWeek(fromText, { nowDateKey: "2026-12-04" }).length, 2);
  assert.equal(normalizeOwnerWeek(fromText, { nowDateKey: "2026-12-10" }).length, 0);
});

test("cambio de rutina (gimnasio lunes en vez de martes y jueves): se aísla por red, prioriza en prompt y pasa el guard", async () => {
  const docs = createMemoryDocStore();
  const waStyles = createStyleRegistry({ docs, ns: "wa:style" });
  const igStyles = createStyleRegistry({ docs, ns: "ig:style" });

  waStyles.general.writeAbout("- Rutina diaria: Voy al gimnasio martes y jueves");
  igStyles.general.writeAbout("- Rutina diaria: Voy al gimnasio martes y jueves");

  const mon19 = Date.UTC(2026, 10, 30, 22, 0); // lunes 30/11/2026 19:00 AR
  const snap = await extractTemporalSnapshot({
    about: waStyles.general.readAbout(),
    history: [
      { role: "user", content: "qué hacías?", ts: mon19 },
      { role: "assistant", content: "recién salgo del gimnasio, esta semana vine hoy lunes", ts: mon19 + 60_000, manual: true },
    ],
    nowMs: mon19,
    timezone: "America/Argentina/Buenos_Aires",
    provider: {},
    chat: async () => JSON.stringify({
      facts: [],
      episodes: [],
      ownerWeek: [{ date: "2026-11-30", summary: "Fui al gimnasio el lunes cambiando la rutina de martes y jueves", ttlDays: 7 }],
      upcomingEvents: [],
    }),
  });

  waStyles.mergeOwnerWeek(snap.ownerWeek, "2026-11-30");

  // WhatsApp e Instagram no se conectan ni cruzan estado
  assert.equal(waStyles.readOwnerWeek("2026-12-04").length, 1);
  assert.equal(igStyles.readOwnerWeek("2026-12-04").length, 0);

  const fri10 = Date.UTC(2026, 11, 4, 13, 0); // viernes 04/12/2026 10:00 AR
  const res = await respond([{ role: "user", content: "fuiste a entrenar esta semana?", ts: fri10 }], { contact: "54911" }, {
    now: () => fri10,
    getConfig: () => ({ timezone: "America/Argentina/Buenos_Aires", guard: { enabled: true, maxRetries: 0 }, burst: { min: 1, max: 1 }, provider: {} }),
    load: (id, dateKey) => ({
      ...waStyles.load(id, dateKey),
      lexicon: { words: { si: 5, el: 5 }, top: ["si"] },
    }),
    chat: async (_p, system) => {
      assert.match(system, /Tu semana \/ hoy/);
      assert.match(system, /\[30\/11\/2026\] Fui al gimnasio el lunes/);
      assert.match(system, /priorizá "Tu semana \/ hoy"/);
      return "si fui el lunes al gimnasio";
    },
  });

  assert.equal(res.blocked, null);
  assert.equal(res.parts[0].text, "si fui el lunes al gimnasio");
});

test("mergeOwnerWeek conserva notas manuales al sumar automáticas", () => {
  const manual = normalizeOwnerWeek("Viajo a Rosario el finde", { nowDateKey: "2026-12-04" });
  const merged = mergeOwnerWeek(manual, [{ date: "2026-12-04", summary: "Fui al dentista" }], { nowDateKey: "2026-12-04" });
  assert.equal(merged.length, 2);
  assert.equal(merged[0].source, "manual");
  assert.equal(merged[1].source, "auto");
  assert.match(formatOwnerWeekBlock(merged), /Viajo a Rosario/);
});
