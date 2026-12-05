import "dotenv/config";
import { createTokens } from "./auth.js";
import { createStoreClient } from "./adapters/store-client.js";
import { createCipher, parseKey } from "./secrets.js";
import { createApp } from "./app.js";

// Todo lo persistente (cuentas, sesiones, config, estilo, historial, sesión de WhatsApp…) vive en el servicio
// de persistencia (services/store). Este proceso no guarda nada en disco.
let client, tokens, cipher;
try {
  client = createStoreClient({ url: process.env.STORE_URL, token: process.env.STORE_API_TOKEN });
  tokens = createTokens({ client, secret: process.env.JWT_SECRET });
  cipher = createCipher(parseKey(process.env.DATA_ENCRYPTION_KEY));
} catch (e) {
  console.error(`Configuración incompleta: ${e.message}. Mirá .env.example.`);
  process.exit(1);
}
if (!cipher.enabled) console.warn("⚠️  Sin DATA_ENCRYPTION_KEY: las API keys y tokens se guardan sin cifrar en el store.");

const { app, accounts, tenants } = createApp({ client, tokens, cipher, trustProxy: process.env.TRUST_PROXY, staticDir: "web/dist" });

const PORT = process.env.PORT || 3001;
// Por defecto solo acepta conexiones de esta máquina. Para publicarlo, ponelo detrás de un proxy con HTTPS
// (y HOST=127.0.0.1), o usá HOST=0.0.0.0 si el proxy está en otra máquina.
const HOST = process.env.HOST || "127.0.0.1";
// Los bots arrancan recién cuando el puerto quedó tomado: si ya hay otra instancia corriendo, esta se va
// sin conectarse (dos instancias con la misma sesión de WhatsApp se la pisan: error 440 y desconexiones).
app.listen(PORT, HOST, async () => {
  console.log(`Panel API en http://${HOST}:${PORT}`);
  try {
    if (!(await accounts.count())) console.log("No hay cuentas todavía: la primera que se registre en el panel será admin.");
    await tenants.startAll();
  } catch (e) { console.error(`No pude cargar las cuentas: ${e.message}`); }
}).on("error", (e) => {
  if (e.code !== "EADDRINUSE") throw e;
  console.error(`El puerto ${PORT} ya está en uso: hay otra instancia del bot corriendo. Cerrala (lsof -i :${PORT}) y volvé a arrancar.`);
  process.exit(1);
});

// Al apagar (Ctrl+C, o `--watch` reiniciando) se cierran los sockets sin desvincular y se guarda lo pendiente
// en el store: evita que la conexión vieja le "robe" la sesión a la nueva (error 440) y que se pierdan datos.
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => {
  const exit = () => process.exit(0);
  tenants.stopAll().then(exit, exit);
  setTimeout(exit, 5000).unref();
});
