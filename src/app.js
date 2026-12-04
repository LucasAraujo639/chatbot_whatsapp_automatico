// Arma la app Express del panel: seguridad, webhook de Instagram por cuenta, autenticación y la API de cada
// cuenta. No lee variables de entorno ni escucha puertos (eso es server.js): así los tests usan el mismo cableado.
import express from "express";
import { createAccounts, createThrottle } from "./auth.js";
import { createAuth } from "./routes/auth.js";
import { createTenantManager } from "./tenants.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * @param {{ client: object, tokens: ReturnType<import("./auth.js").createTokens>, cipher?: object,
 *           tenants?: ReturnType<typeof createTenantManager>, trustProxy?: string, staticDir?: string }} deps
 */
export function createApp({ client, tokens, cipher, tenants = createTenantManager({ client, cipher }), trustProxy, staticDir }) {
  const accounts = createAccounts(client);
  const app = express();
  app.disable("x-powered-by");
  // Detrás de un proxy con HTTPS (nginx, Caddy, Cloudflare…): TRUST_PROXY=1 para que req.ip y req.secure
  // (cookie Secure, límite de intentos por IP) usen los datos del proxy. Sin proxy, dejalo vacío.
  if (trustProxy) app.set("trust proxy", /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
  app.use((_, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    });
    next();
  });

  // Webhook de Instagram de cada cuenta (/webhooks/instagram/<id de usuario>): público (lo llama Meta) y con el
  // cuerpo crudo para verificar la firma; va antes de express.json. Cada cuenta valida con SU verify token y app secret.
  app.use("/webhooks/instagram/:userId", async (req, res, next) => {
    try {
      const id = req.params.userId;
      if (!UUID_RE.test(id) || !(tenants.peek(id) || (await client.getUser(id)))) return res.sendStatus(404);
      (await tenants.get(id)).webhookRouter(req, res, next);
    } catch (e) { console.error(e); res.sendStatus(503); }
  });
  app.use(express.json({ limit: "20mb" }));

  // Autenticación: todo /api pide sesión salvo /api/auth/{register,login,refresh,logout}.
  const auth = createAuth({
    accounts,
    tokens,
    ipThrottle: createThrottle({ max: 20 }),
    userThrottle: createThrottle({ max: 5 }),
    registerThrottle: createThrottle({ max: 5, windowMs: 60 * 60 * 1000 }),
    onDeleteUser: (id) => tenants.stop(id),
  });
  app.use("/api", auth.csrf);
  app.use("/api/auth", auth.authRouter);
  app.use("/api", auth.authenticate);
  app.use("/api/users", auth.usersRouter);
  // El resto de /api es el panel de la cuenta logueada: su bot, su config, sus datos.
  app.use("/api", async (req, res, next) => {
    let tenant;
    try { tenant = await tenants.get(req.user.id); } catch (e) {
      console.error(e);
      return res.status(503).json({ error: "No pude cargar tu cuenta: el servicio de datos no responde" });
    }
    tenant.router(req, res, next);
  });

  if (staticDir) app.use(express.static(staticDir));
  return { app, accounts, tenants };
}
