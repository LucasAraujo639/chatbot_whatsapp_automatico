import test from "node:test";
import assert from "node:assert/strict";
import { parseReply, formatIncoming, plainText, humanizeText } from "../src/reply-parser.js";

test("sin marcadores: partes sin cita", () => assert.deepEqual(parseReply("hola\n---\n que tal \n---\n", 0), [{ text: "hola", replyTo: null }, { text: "que tal", replyTo: null }]));
test("marcador válido → replyTo", () => assert.deepEqual(parseReply("[2] jaja sí", 3), [{ text: "jaja sí", replyTo: 2 }]));
test("marcador fuera de rango se descarta pero se limpia el texto", () => assert.deepEqual(parseReply("[7] jaja", 2), [{ text: "jaja", replyTo: null }]));
test("un número en medio del texto no es marcador", () => assert.deepEqual(parseReply("tengo [2] gatos", 3), [{ text: "tengo [2] gatos", replyTo: null }]));
test("partes vacías se ignoran", () => assert.deepEqual(parseReply("[1]\n---\n   ", 2), []));
test("formatIncoming numera solo si hay varios", () => {
  assert.equal(formatIncoming(["hola"]), "hola");
  assert.equal(formatIncoming(["a", "b"]), "[1] a\n[2] b");
});
test("separador tolera CRLF y espacios alrededor de ---", () => {
  assert.deepEqual(parseReply("hola\r\n --- \r\n[2] todo bien", 2), [
    { text: "hola", replyTo: null },
    { text: "todo bien", replyTo: 2 },
  ]);
});
test("plainText para historial no lleva marcadores", () => assert.equal(plainText(parseReply("[1] a\n---\nb", 1)), "a\n---\nb"));
test("colapsa saltos de línea internos en una sola línea", () => {
  assert.deepEqual(parseReply("hola todo bien?\nrecién llego\n\nvos qué hacés?", 0), [
    { text: "hola todo bien? recién llego vos qué hacés?", replyTo: null },
  ]);
  assert.deepEqual(parseReply("[2] jaja sí\nre colgado\n---\ny vos?", 2), [
    { text: "jaja sí re colgado", replyTo: 2 },
    { text: "y vos?", replyTo: null },
  ]);
});
test("separa citas [N] en líneas distintas aunque falte ---", () => {
  assert.deepEqual(parseReply("[1] jaja mal\n[2] sí tipo 8 llego", 2), [
    { text: "jaja mal", replyTo: 1 },
    { text: "sí tipo 8 llego", replyTo: 2 },
  ]);
});
test("humanizeText quita rastros de IA (markdown, comillas, guiones largos y punto final en informal)", () => {
  assert.equal(humanizeText('"**jaja** sí."', { replyStyle: "informal" }), "jaja sí");
  assert.equal(humanizeText("- todo bien — vos?", { replyStyle: "informal" }), "todo bien, vos?");
  assert.equal(humanizeText("bueno...", { replyStyle: "informal" }), "bueno...");
  assert.equal(humanizeText("Hola, todo muy bien.", { replyStyle: "formal" }), "Hola, todo muy bien.");
});
