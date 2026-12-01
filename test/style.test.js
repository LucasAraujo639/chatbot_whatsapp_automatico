import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseText, participants, buildExamples, statsOf, buildCorpus, buildProfile } from "../src/style.js";
import { createStyleFiles, createStyleRegistry } from "../src/adapters/style-files.js";

const msg = (who, text) => ({ who, text });

test("parseText lee el formato Android (fecha, hora - autor: texto)", () => {
  const raw = "12/03/2024, 10:15 - Ana: hola\n12/03/2024, 10:16 - Lucas: buenas";
  assert.deepEqual(parseText(raw), [msg("Ana", "hola"), msg("Lucas", "buenas")]);
});

test("parseText lee el formato iOS ([fecha, hora:seg] autor: texto)", () => {
  assert.deepEqual(parseText("[12/03/24, 10:15:30] Ana: hola"), [msg("Ana", "hola")]);
});

test("parseText une las líneas sin fecha al mensaje anterior", () => {
  const raw = "12/03/2024, 10:15 - Ana: primera línea\nsegunda línea\n\ntercera";
  assert.deepEqual(parseText(raw), [msg("Ana", "primera línea\nsegunda línea\ntercera")]);
});

test("parseText descarta multimedia, mensajes eliminados y 'null'", () => {
  const raw = [
    "12/03/2024, 10:15 - Ana: <Multimedia omitido>",
    "12/03/2024, 10:16 - Ana: Eliminaste este mensaje",
    "12/03/2024, 10:17 - Ana: null",
    "12/03/2024, 10:18 - Ana: image omitted",
    "12/03/2024, 10:19 - Ana: este sí",
  ].join("\n");
  assert.deepEqual(parseText(raw), [msg("Ana", "este sí")]);
});

test("parseText soporta saltos de línea de Windows y texto vacío", () => {
  assert.deepEqual(parseText("12/03/2024, 10:15 - Ana: a\r\n12/03/2024, 10:16 - Lucas: b"), [msg("Ana", "a"), msg("Lucas", "b")]);
  assert.deepEqual(parseText(""), []);
});

test("participants cuenta mensajes por persona, de más a menos", () => {
  const msgs = [msg("Ana", "a"), msg("Lucas", "b"), msg("Lucas", "c")];
  assert.deepEqual(participants(msgs), [{ name: "Lucas", count: 2 }, { name: "Ana", count: 1 }]);
});

test("buildExamples arma pares solo cuando Lucas contesta al contacto", () => {
  const msgs = [msg("Ana", "hola"), msg("Lucas", "buenas"), msg("Lucas", "qué tal"), msg("Ana", "bien"), msg("Lucas", "genial")];
  assert.deepEqual(buildExamples(msgs, "Lucas"), [{ them: "hola", me: "buenas" }, { them: "bien", me: "genial" }]);
});

test("buildExamples limita la cantidad y se queda con los más recientes", () => {
  const msgs = [];
  for (let i = 0; i < 10; i++) msgs.push(msg("Ana", `a${i}`), msg("Lucas", `l${i}`));
  const out = buildExamples(msgs, "Lucas", 3);
  assert.equal(out.length, 3);
  assert.equal(out.at(-1).me, "l9");
});

test("statsOf calcula cantidad, largo medio, emojis y % en minúscula", () => {
  const msgs = [msg("Lucas", "hola 😂"), msg("Lucas", "Qué tal 😂😍"), msg("Ana", "no cuenta 🙈")];
  const s = statsOf(msgs, "Lucas");
  assert.equal(s.count, 2);
  assert.equal(s.avgLen, Math.round(("hola 😂".length + "Qué tal 😂😍".length) / 2));
  assert.equal(s.topEmoji, "😂 😍");
  assert.equal(s.lowercasePct, 50);
});

test("statsOf no falla si la persona no escribió nada", () => {
  assert.deepEqual(statsOf([msg("Ana", "hola")], "Lucas"), { count: 0, avgLen: 0, topEmoji: "", lowercasePct: 0 });
});

test("buildCorpus agrupa tandas: contexto del contacto (últimos N) → tanda de Lucas (hasta M)", () => {
  const msgs = [msg("Ana", "1"), msg("Ana", "2"), msg("Ana", "3"), msg("Ana", "4"), msg("Lucas", "a"), msg("Lucas", "b"), msg("Lucas", "c")];
  assert.deepEqual(buildCorpus(msgs, "Lucas", { theirContext: 3, maxMine: 2 }), [{ them: ["2", "3", "4"], me: ["a", "b"] }]);
});

test("buildCorpus ignora tandas de Lucas que no responden a nadie", () => {
  assert.deepEqual(buildCorpus([msg("Lucas", "hola"), msg("Ana", "hey")], "Lucas"), []);
});

test("buildProfile + style-files guardan perfil, corpus y léxico, y load* los devuelve", () => {
  const files = createStyleFiles({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "style-")) });
  assert.equal(files.loadProfile(), null); // sin archivos todavía
  const msgs = [msg("Ana", "hola"), msg("Lucas", "buenas"), msg("Ana", "todo bien?"), msg("Lucas", "sí, vos?")];
  const profile = files.saveProfile(buildProfile(msgs, "Lucas"));
  assert.equal(profile.me, "Lucas");
  assert.equal(profile.usedMessages, 4);
  assert.equal(profile.pairs, 2);
  assert.deepEqual(files.loadProfile(), profile);
  assert.equal(files.loadCorpus().length, 2);
  assert.ok(files.loadLexicon());
});

test("buildProfile usa solo los últimos N mensajes", () => {
  const msgs = [msg("Ana", "viejo"), msg("Lucas", "viejo"), msg("Ana", "nuevo"), msg("Lucas", "nuevo")];
  assert.equal(buildProfile(msgs, "Lucas", 2).profile.usedMessages, 2);
});

test("style-files guarda y relee Datos sobre vos, y load() junta todo", () => {
  const files = createStyleFiles({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "style-")), allowlist: { list: () => ["holuu"] } });
  assert.equal(files.readAbout(), "");
  files.writeAbout("estudio sistemas");
  assert.deepEqual(files.load(), { about: "estudio sistemas", profile: null, corpus: null, lexicon: null, allowlist: ["holuu"] });
});

test("parseText quita la marca de mensaje editado (inglés y español)", () => {
  const raw = "12/05/2024, 10:00 - Yo: Mala <This message was edited>\n12/05/2024, 10:01 - Yo: hola <Se editó este mensaje.>";
  assert.deepEqual(parseText(raw).map((m) => m.text), ["Mala", "hola"]);
});

test("registro de estilos: sin estilo propio usa el general; con estilo propio, el suyo; borrar vuelve al general", () => {
  const styles = createStyleRegistry({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "styles-")) });
  styles.general.saveProfile(buildProfile([msg("Ana", "hola"), msg("Lucas", "buenas")], "Lucas"));
  styles.general.writeAbout("estudio sistemas");
  const NUM = "5491100000000";

  let data = styles.load(NUM);
  assert.equal(data.ownStyle, false);
  assert.equal(data.corpus[0].me[0], "buenas");
  assert.equal(data.notes, "");

  styles.forContact(NUM).saveProfile(buildProfile([msg("Jefe", "hola"), msg("Lucas", "buen día, cómo está?")], "Lucas"));
  styles.writeNotes(NUM, "formal");
  data = styles.load(NUM);
  assert.equal(data.ownStyle, true);
  assert.equal(data.corpus[0].me[0], "buen día, cómo está?");
  assert.equal(data.about, "estudio sistemas"); // Datos sobre vos es uno solo
  assert.equal(data.notes, "formal");
  assert.equal(styles.load("5491199999999").ownStyle, false); // otros contactos no se ven afectados
  assert.equal(styles.load().ownStyle, false);                 // sin contacto: general

  styles.deleteContactStyle(NUM);
  assert.equal(styles.load(NUM).ownStyle, false);
  assert.equal(styles.readNotes(NUM), "formal"); // las notas se conservan
});

test("registro de estilos: el número solo puede tener dígitos (no arma rutas fuera de data/)", () => {
  const styles = createStyleRegistry({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "styles-")) });
  assert.throws(() => styles.writeNotes("../../x", "hola"), /inválido/);
  assert.throws(() => styles.forContact("../.."), /inválido/);
});

test("registro de estilos: acepta el id de un grupo", () => {
  const styles = createStyleRegistry({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "styles-")) });
  styles.writeNotes("120363000000000001@g.us", "grupo de amigos, de joda");
  assert.equal(styles.load("120363000000000001@g.us").notes, "grupo de amigos, de joda");
});
