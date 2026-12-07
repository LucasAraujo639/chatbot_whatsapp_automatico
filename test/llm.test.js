import test from "node:test";
import assert from "node:assert/strict";
import { chat, isChatModel, listModels } from "../src/llm.js";

const provider = { baseUrl: "https://api.example.com/v1///", apiKey: "sk-test", model: "m", maxTokens: 50, temperature: 0.2 };

// Reemplaza fetch (frontera de red) y restaura al terminar.
async function withFetch(impl, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push({ url, opts }); return impl(url, opts); };
  try { await fn(calls); } finally { globalThis.fetch = real; }
}
const reply = (content) => new Response(JSON.stringify({ choices: [{ message: { content } }] }));

test("chat manda sistema + historial al endpoint /chat/completions con la clave", async () => {
  await withFetch(() => reply("hola"), async (calls) => {
    const out = await chat(provider, "SYS", [{ role: "user", content: "hey" }]);
    assert.equal(out, "hola");
    const { url, opts } = calls[0];
    assert.equal(url, "https://api.example.com/v1/chat/completions"); // sin barras de más
    assert.equal(opts.headers.Authorization, "Bearer sk-test");
    const body = JSON.parse(opts.body);
    assert.deepEqual(body.messages, [{ role: "system", content: "SYS" }, { role: "user", content: "hey" }]);
    assert.deepEqual([body.model, body.max_tokens, body.temperature], ["m", 50, 0.2]);
  });
});

test("chat no manda Authorization si no hay API key", async () => {
  await withFetch(() => reply("ok"), async (calls) => {
    await chat({ ...provider, apiKey: "" }, "S", []);
    assert.equal(calls[0].opts.headers.Authorization, undefined);
  });
});

test("chat quita los bloques <think> del modelo y recorta espacios", async () => {
  await withFetch(() => reply("<think>razono\nmucho</think>  respuesta \n"), async () => {
    assert.equal(await chat(provider, "S", []), "respuesta");
  });
});

test("chat devuelve texto vacío si el modelo no trae contenido", async () => {
  await withFetch(() => new Response(JSON.stringify({ choices: [] })), async () => {
    assert.equal(await chat(provider, "S", []), "");
  });
});

test("chat lanza error con el status y un extracto del cuerpo si la API falla", async () => {
  await withFetch(() => new Response("x".repeat(500), { status: 429 }), async () => {
    await assert.rejects(chat(provider, "S", []), (e) => e.message.startsWith("LLM 429: ") && e.message.length <= "LLM 429: ".length + 300);
  });
});

test("listModels devuelve los ids (soporta data[] y models[])", async () => {
  await withFetch(() => new Response(JSON.stringify({ data: [{ id: "a" }, { id: "b" }, {}] })), async (calls) => {
    assert.deepEqual(await listModels(provider), ["a", "b"]);
    assert.equal(calls[0].url, "https://api.example.com/v1/models");
  });
  await withFetch(() => new Response(JSON.stringify({ models: [{ name: "c" }] })), async () => {
    assert.deepEqual(await listModels(provider), ["c"]);
  });
});

test("listModels lanza error si la API responde con falla", async () => {
  await withFetch(() => new Response("no autorizado", { status: 401 }), async () => {
    await assert.rejects(listModels(provider), /^Error: 401: no autorizado/);
  });
});

test("error de red: explica qué pasó en vez de 'fetch failed'", async () => {
  const refused = () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }); };
  await withFetch(refused, async () => {
    await assert.rejects(listModels({ baseUrl: "http://localhost:11434/v1" }), /No se pudo conectar con http:\/\/localhost:11434\/v1\/models: no hay nada escuchando/);
  });
});

test("URL base con espacios se recorta; sin http(s) se rechaza sin llamar", async () => {
  await withFetch(() => new Response(JSON.stringify({ data: [{ id: "m1" }] })), async (calls) => {
    assert.deepEqual(await listModels({ baseUrl: "  https://api.example.com/v1/ " }), ["m1"]);
    assert.equal(calls[0].url, "https://api.example.com/v1/models");
    await assert.rejects(listModels({ baseUrl: "api.example.com" }), /URL base inválida/);
    assert.equal(calls.length, 1);
  });
});

const replyCut = (content) => new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "length" }] }));

test("chat reintenta con más tokens si la respuesta se cortó (modelo que razona)", async () => {
  let n = 0;
  await withFetch(() => (n++ === 0 ? replyCut("[") : reply("Una milanesa")), async (calls) => {
    assert.equal(await chat(provider, "S", []), "Una milanesa");
    assert.deepEqual(calls.map((c) => JSON.parse(c.opts.body).max_tokens), [50, 1024]);
  });
});

test("chat lanza error claro si sigue cortada después del reintento (nunca devuelve medio mensaje)", async () => {
  await withFetch(() => replyCut(""), async () => {
    await assert.rejects(chat(provider, "S", []), /se cortó por el límite de tokens/);
  });
});

test("chat descarta un <think> sin cerrar", async () => {
  await withFetch(() => reply("hola <think>pensando sin terminar"), async () => {
    assert.equal(await chat(provider, "S", []), "hola");
  });
});

test("listModels deja solo modelos rápidos (descarta gratis, no-chat, pesados, generales, creativos y experimentales) y pone primero al recomendado", async () => {
  const excluded = [
    // Gratis
    "big-pickle", "mimo-v2.6-flash-free", "deepseek-v4.1-flash-free", "iceman-free",
    "flint-40b-free", "nemotron-3.5-super-vl-free", "nemotron-3.5-lightning-free",
    "hy4-flash-free", "subq-savant-1.4-free", "seaglass-alpha-free", "tinsel-alpha-free",
    // No-chat
    "text-embedding-3-small", "gemini-embedding-001", "bge-m3", "voyage-4",
    "gpt-image-2.5-sunburst", "gemini-nano-banana-2.1", "grok-imagine-image-2.0",
    "grok-imagine-video-1.5", "gpt-transcribe", "grok-voice-transcribe-2.0",
    "gpt-live-1", "whisper-large-v3", "gpt-5.3-codex", "grok-build-0.1",
    "gemini-decision-1", "llama-guard-4-12b",
    // Pesados
    "claude-opus-4-5", "claude-opus-5-5", "deepseek-v4-pro", "gpt-5.4-pro", "gpt-5.5-pro",
    "kimi-k3.1-pro", "qwen3.8-max",
    // Generales
    "claude-sonnet-4-5", "claude-sonnet-5-5", "gemini-4-argon", "gemini-4-neon",
    "glm-5.3", "gpt-5", "gpt-5.4", "gpt-5.5", "gpt-6-astra", "gpt-6.2-sol",
    "grok-4.7", "kimi-k3", "minimax-m3", "mistral-large-4", "qwen3.6-plus",
    // Creativos y experimentales
    "claude-fable-5", "claude-fable-5-2", "muse-spark-1.3", "muse-wonder-1.0", "muse-ember-1.0",
  ];
  const fastInput = [
    "claude-haiku-4-5", "claude-haiku-5-5",
    "deepseek-v4.1-flash", "deepseek-v4.1-flash-ultra-fast",
    "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.8-flash",
    "glm-5.3-flash", "gpt-5-nano", "gpt-5.4-mini", "gpt-5.4-nano", "qwen3.8-flash",
  ];
  const expected = [
    "deepseek-v4.1-flash",
    "claude-haiku-4-5", "claude-haiku-5-5",
    "deepseek-v4.1-flash-ultra-fast",
    "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.8-flash",
    "glm-5.3-flash", "gpt-5-nano", "gpt-5.4-mini", "gpt-5.4-nano", "qwen3.8-flash",
  ];
  const payload = { data: [...excluded, ...fastInput].map((id) => ({ id })) };
  await withFetch(() => new Response(JSON.stringify(payload)), async () => {
    assert.deepEqual(await listModels(provider), expected);
  });
});

test("listModels en proveedores locales sin etiquetas rápidas (ej. Ollama) mantiene los de chat", async () => {
  const payload = { data: [{ id: "llama3.2" }, { id: "nomic-embed-text" }, { id: "gemma2" }] };
  await withFetch(() => new Response(JSON.stringify(payload)), async () => {
    assert.deepEqual(await listModels(provider), ["llama3.2", "gemma2"]);
  });
});

test("isChatModel también respeta metadatos de tipo o modalidad cuando la API los informa", () => {
  assert.equal(isChatModel({ id: "modelo-raro", type: "embedding" }), false);
  assert.equal(isChatModel({ id: "modelo-raro", architecture: { output_modalities: ["image"] } }), false);
  assert.equal(isChatModel({ id: "modelo-raro", architecture: { modality: "text->audio" } }), false);
  assert.equal(isChatModel({ id: "modelo-raro", architecture: { output_modalities: ["text"], modality: "text+image->text" } }), true);
});
