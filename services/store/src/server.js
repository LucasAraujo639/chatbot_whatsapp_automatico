// Arranque del servicio de persistencia: PostgreSQL (DATABASE_URL) o, con STORE_MEMORY=1, en memoria (solo pruebas).
try { process.loadEnvFile?.(); } catch (e) { if (e.code !== "ENOENT") throw e; }

import pg from "pg";
import { createApp } from "./app.js";
import { createPostgresRepo, migrate } from "./repo-postgres.js";
import { createMemoryRepo } from "./repo-memory.js";

const { STORE_API_TOKEN, DATABASE_URL, STORE_MEMORY, STORE_PORT = 4000, STORE_HOST = "127.0.0.1" } = process.env;

let repo, pool;
if (STORE_MEMORY === "1") {
  console.warn("⚠️  Store en memoria: los datos se pierden al reiniciar.");
  repo = createMemoryRepo();
} else {
  if (!DATABASE_URL) { console.error("Falta DATABASE_URL (ej. postgres://contestador:clave@localhost:5432/contestador)"); process.exit(1); }
  pool = new pg.Pool({ connectionString: DATABASE_URL, max: 10 });
  await migrate(pool);
  repo = createPostgresRepo(pool);
}

let app;
try { app = createApp({ repo, apiToken: STORE_API_TOKEN }); } catch (e) { console.error(e.message); process.exit(1); }
const server = app.listen(STORE_PORT, STORE_HOST, () => console.log(`Store en http://${STORE_HOST}:${STORE_PORT}`));
server.on("error", (e) => {
  if (e.code !== "EADDRINUSE") throw e;
  console.error(`El puerto ${STORE_PORT} ya está en uso: hay otra instancia del store corriendo. Cerrala (lsof -i :${STORE_PORT}) y volvé a arrancar.`);
  process.exit(1);
});

for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => server.close(async () => { await pool?.end(); process.exit(0); }));
