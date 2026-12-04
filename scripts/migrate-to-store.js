// Sube los datos del formato viejo (una sola cuenta: data/ y la sesión de WhatsApp en auth/) a una cuenta del
// servicio de persistencia, para no perder la sesión vinculada, el estilo entrenado, contactos ni historial.
//   npm run migrate -- <usuario> [--data data] [--auth auth]
// La cuenta tiene que existir (registrala en el panel o con `npm run user`). Correrlo con el bot APAGADO.
// No borra data/ ni auth/: cuando compruebes que todo anda, guardalos como respaldo o borralos vos.
import "dotenv/config";
import { legacyDocuments } from "../src/legacy-import.js";
import { createCipher, parseKey } from "../src/secrets.js";
import { storeFromEnv, findUserOrExit } from "./store.js";

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args.splice(i, 2)[1] : def; };
const dataDir = opt("data", "data"), authDir = opt("auth", "auth");
const [login] = args;
if (!login) { console.error("Uso: npm run migrate -- <usuario> [--data data] [--auth auth]"); process.exit(1); }

const client = storeFromEnv();
const user = await findUserOrExit(client, login);
const cipher = createCipher(parseKey(process.env.DATA_ENCRYPTION_KEY));
const docs = legacyDocuments({ dataDir, authDir, cipher });
if (!docs.length) { console.error(`No encontré nada para migrar en ${dataDir}/ ni ${authDir}/.`); process.exit(1); }

const BATCH = 1000;
for (let i = 0; i < docs.length; i += BATCH) {
  await client.putDocuments(user.id, docs.slice(i, i + BATCH));
  process.stdout.write(`\rSubiendo… ${Math.min(i + BATCH, docs.length)}/${docs.length}`);
}
const byNs = docs.reduce((acc, d) => ({ ...acc, [d.namespace]: (acc[d.namespace] ?? 0) + 1 }), {});
console.log(`\nListo: ${docs.length} documentos en la cuenta "${user.username}".`);
for (const [ns, n] of Object.entries(byNs).sort()) console.log(`  ${ns.padEnd(18)} ${n}`);
if (!cipher.enabled) console.warn("⚠️  Sin DATA_ENCRYPTION_KEY: la API key y los tokens quedaron sin cifrar.");
