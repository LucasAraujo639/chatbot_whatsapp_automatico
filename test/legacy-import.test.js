import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { legacyDocuments } from "../src/legacy-import.js";
import { createCipher } from "../src/secrets.js";
import { createMemoryDocStore } from "../src/adapters/doc-store.js";
import { createConfig } from "../src/config.js";
import { createStyleRegistry } from "../src/adapters/style-docs.js";
import { useStoreAuthState } from "../src/adapters/wa-auth-docs.js";

test("migración: data/ y auth/ del formato viejo quedan como documentos que el bot lee igual", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-"));
  const w = (rel, content) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), typeof content === "string" ? content : JSON.stringify(content)); };
  w("data/config.json", { ownerName: "Lucas", provider: { apiKey: "sk-123" } });
  w("data/history.json", { "549111": [{ role: "user", content: "hola" }] });
  w("data/group-history.json", { "1203@g.us": [] });
  w("data/style-profile.json", { me: "Lucas", examples: [] });
  w("data/about-me.md", "estudio sistemas");
  w("data/contacts/549111/notes.md", "formal");
  w("data/contacts/549111/style-profile.json", { me: "Lucas" });
  w("data/instagram/history.json", { "ig1": [] });
  w("data/address-book.json", ["549111"]);
  w("auth/creds.json", { me: { id: "549:1@s.whatsapp.net" }, noiseKey: { private: { type: "Buffer", data: "AQID" } } });
  w("auth/pre-key-7.json", { public: { type: "Buffer", data: "BAU=" } });
  w("auth/sender-key-1203@g.us--5_1-0.json", { x: 1 });

  const cipher = createCipher(crypto.randomBytes(32));
  const list = legacyDocuments({ dataDir: path.join(root, "data"), authDir: path.join(root, "auth"), cipher });
  const docs = createMemoryDocStore();
  for (const d of list) docs.write(d.namespace, d.key, d.value);

  assert.match(docs.read("config", "main").provider.apiKey, /^enc:v1:/);
  assert.equal(createConfig({ docs, cipher }).getConfig().provider.apiKey, "sk-123");
  assert.equal(docs.read("wa:history", "549111")[0].content, "hola");
  assert.deepEqual(docs.read("wa:group-history", "1203@g.us"), []);
  assert.deepEqual(docs.read("ig:history", "ig1"), []);
  assert.deepEqual(docs.read("wa:address-book", "main"), ["549111"]);

  const styles = createStyleRegistry({ docs, ns: "wa:style" });
  const s = styles.load("549111");
  assert.equal(s.ownStyle, true);
  assert.equal(s.notes, "formal");
  assert.equal(s.about, "estudio sistemas");

  const auth = useStoreAuthState(docs);
  assert.deepEqual([...auth.state.creds.noiseKey.private], [1, 2, 3]);
  assert.deepEqual([...(await auth.state.keys.get("pre-key", ["7"]))["7"].public], [4, 5]);
  assert.ok((await auth.state.keys.get("sender-key", ["1203@g.us--5_1:0"]))["1203@g.us--5_1:0"]); // mismo nombre que el archivo
});
