// Vacía la bandeja de desconocidos de una cuenta para volver a probar desde cero. No toca la sesión de
// WhatsApp, ni la configuración, ni el historial con tus contactos.
//   npm run reset:inbox -- <usuario> [whatsapp|instagram]
// Correrlo con el bot APAGADO: si está prendido, tiene la bandeja en memoria y la vuelve a guardar con el
// próximo mensaje.
import net from "node:net";
import { storeFromEnv, findUserOrExit } from "./store.js";

const [login, platform = "whatsapp"] = process.argv.slice(2);
const NS = { whatsapp: "wa:inbox", instagram: "ig:inbox" }[platform];
if (!login || !NS) { console.error("Uso: npm run reset:inbox -- <usuario> [whatsapp|instagram]"); process.exit(1); }
const PORT = Number(process.env.PORT || 3001);

const inUse = await new Promise((resolve) => {
  const s = net.connect(PORT, "127.0.0.1", () => { s.end(); resolve(true); });
  s.on("error", () => resolve(false));
});
if (inUse) {
  console.error(`El bot está corriendo (puerto ${PORT} ocupado). Cortalo con Ctrl+C y volvé a correr esto.`);
  process.exit(1);
}

const client = storeFromEnv();
const user = await findUserOrExit(client, login);
await client.deleteNamespace(user.id, NS);
console.log(`Bandeja de desconocidos de ${platform} de "${user.username}" vaciada.`);
