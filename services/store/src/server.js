// Arranque del servicio de persistencia: PostgreSQL (DATABASE_URL) o, con STORE_MEMORY=1, en memoria (solo pruebas).
try { process.loadEnvFile?.(); } catch (e) { if (e.code !== "ENOENT") throw e; }

import pg from "pg";
import { createApp } from "./app.js";
import { createPostgresRepo, migrate } from "./repo-postgres.js";
import { createMemoryRepo } from "./repo-memory.js";
import { retryTransient } from "./retry.js";

const { STORE_API_TOKEN, DATABASE_URL, STORE_MEMORY, STORE_PORT = 4000, STORE_HOST = "127.0.0.1" } = process.env;

const shutdownController = new AbortController();
let server;
let pool;

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.once(sig, () => {
    shutdownController.abort();
    if (!server) return pool ? pool.end().finally(() => process.exit(0)) : process.exit(0);
    server.close(async () => { await pool?.end(); process.exit(0); });
  });
}

let repo;
if (STORE_MEMORY === "1") {
  console.warn("⚠️  Store en memoria: los datos se pierden al reiniciar.");
  repo = createMemoryRepo();
} else {
  if (!DATABASE_URL) { console.error("Falta DATABASE_URL (ej. postgres://contestador:clave@localhost:5432/contestador)"); process.exit(1); }
  pool = new pg.Pool({ connectionString: DATABASE_URL, max: 10 });
  // Evita que un error en una conexión ociosa (ej. reinicio de Postgres) tumbe todo el proceso.
  pool.on("error", (err) => console.error("Error en conexión ociosa de PostgreSQL:", err.message));
  try {
    await retryTransient(() => migrate(pool), {
      signal: shutdownController.signal,
      onRetry: ({ attempt, maxAttempts, delayMs, err }) => {
        console.warn(`PostgreSQL no disponible (${err.code || err.message}). Reintentando en ${delayMs}ms (${attempt}/${maxAttempts})...`);
      },
    });
  } catch (err) {
    if (shutdownController.signal.aborted) process.exit(0);
    console.error("No se pudo conectar/migrar PostgreSQL:", err.message);
    await pool.end();
    process.exit(1);
  }
  repo = createPostgresRepo(pool);
}

let app;
try { app = createApp({ repo, apiToken: STORE_API_TOKEN }); } catch (e) { console.error(e.message); process.exit(1); }
server = app.listen(STORE_PORT, STORE_HOST, () => console.log(`Store en http://${STORE_HOST}:${STORE_PORT}`));
server.on("error", (e) => {
  if (e.code !== "EADDRINUSE") throw e;
  console.error(`El puerto ${STORE_PORT} ya está en uso: hay otra instancia del store corriendo. Cerrala (lsof -i :${STORE_PORT}) y volvé a arrancar.`);
  process.exit(1);
});
