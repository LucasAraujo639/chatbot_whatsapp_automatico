// Lee el formato viejo (una sola cuenta en data/ y auth/) y lo convierte en documentos del store.
// Lo usa scripts/migrate-to-store.js. No escribe nada: devuelve la lista para subir.
import fs from "node:fs";
import path from "node:path";
import { mapSecrets } from "./secrets.js";

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return undefined; } };
const readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);
const STYLE_FILES = { profile: "style-profile.json", corpus: "style-corpus.json", lexicon: "style-lexicon.json" };

/** Estilo (general + por contacto), historial, bandeja y asistente de un "mundo" (data/ o data/instagram/). */
function world(dir, p, { groups = false, addressBook = false } = {}) {
  const out = [];
  const add = (namespace, key, value) => { if (value !== undefined) out.push({ namespace, key, value }); };

  for (const [id, messages] of Object.entries(readJson(path.join(dir, "history.json")) ?? {})) add(`${p}:history`, id, messages);
  if (groups) for (const [id, messages] of Object.entries(readJson(path.join(dir, "group-history.json")) ?? {})) add(`${p}:group-history`, id, messages);
  add(`${p}:inbox`, "main", readJson(path.join(dir, "unknown-inbox.json")));
  add(`${p}:greeter`, "main", readJson(path.join(dir, "greeter.json")));
  if (addressBook) add(`${p}:address-book`, "main", readJson(path.join(dir, "address-book.json")));

  for (const [key, file] of Object.entries(STYLE_FILES)) add(`${p}:style`, key, readJson(path.join(dir, file)));
  add(`${p}:style`, "about", readText(path.join(dir, "about-me.md")));
  add(`${p}:style`, "allowlist", readJson(path.join(dir, "style-allowlist.json")));

  const contactsDir = path.join(dir, "contacts");
  for (const id of fs.existsSync(contactsDir) ? fs.readdirSync(contactsDir) : []) {
    const cdir = path.join(contactsDir, id);
    if (!fs.statSync(cdir).isDirectory()) continue;
    for (const [key, file] of Object.entries(STYLE_FILES)) add(`${p}:style`, `contacts/${id}/${key}`, readJson(path.join(cdir, file)));
    add(`${p}:style`, `contacts/${id}/notes`, readText(path.join(cdir, "notes.md")));
  }
  return out;
}

/**
 * @param {{ dataDir?: string, authDir?: string, cipher?: { encrypt: (s: string) => string } }} opts
 * @returns {{ namespace: string, key: string, value: any }[]}
 */
export function legacyDocuments({ dataDir = "data", authDir = "auth", cipher = { encrypt: (s) => s } } = {}) {
  const docs = [];
  const config = readJson(path.join(dataDir, "config.json"));
  if (config) docs.push({ namespace: "config", key: "main", value: mapSecrets(config, cipher.encrypt) });
  docs.push(...world(dataDir, "wa", { groups: true, addressBook: true }));
  docs.push(...world(path.join(dataDir, "instagram"), "ig"));
  // Sesión de WhatsApp: cada archivo de auth/ es un documento con el mismo nombre (ver wa-auth-docs.js).
  for (const file of fs.existsSync(authDir) ? fs.readdirSync(authDir) : []) {
    if (!file.endsWith(".json")) continue;
    const value = readJson(path.join(authDir, file));
    if (value !== undefined) docs.push({ namespace: "wa:auth", key: file === "creds.json" ? "creds" : file.slice(0, -5), value });
  }
  return docs;
}
