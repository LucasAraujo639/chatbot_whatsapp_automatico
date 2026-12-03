import "dotenv/config";
import express from "express";
import { getConfig, updateConfig } from "./config.js";
import { startBot, logoutBot, reconnectBot, stopBot, state, events, setContactPaused, unknownInbox, styleFiles, styles, greeterStore, reply, greet, listGroups, NotConnectedError } from "./bot.js";
import { createUnknownRouter } from "./routes/unknown.js";
import { parseText, participants, buildProfile } from "./style.js";
import { chat, listModels } from "./llm.js";
import { createSimulateRouter } from "./routes/simulate.js";
import contactsRouter from "./routes/contacts.js";
import { createVocabularyRouter } from "./routes/vocabulary.js";
import { allowlist } from "./allowlist.js";
import { publicConfig, withoutMaskedKey, resolveProvider } from "./provider-config.js";
import { can, createUserStore, createSessionStore, createThrottle } from "./auth.js";
import { createAuth } from "./routes/auth.js";
import * as ig from "./instagram-bot.js";
import { createInstagramRouter } from "./routes/instagram.js";
import { createInstagramWebhookRouter } from "./routes/instagram-webhook.js";
import { publicInstagramConfig } from "./instagram-config.js";

const app = express();
app.disable("x-powered-by");
// Detrás de un proxy con HTTPS (nginx, Caddy, Cloudflare…): TRUST_PROXY=1 para que req.ip y req.secure
// (cookie Secure, límite de intentos por IP) usen los datos del proxy. Sin proxy, dejalo vacío.
if (process.env.TRUST_PROXY) app.set("trust proxy", /^\d+$/.test(process.env.TRUST_PROXY) ? Number(process.env.TRUST_PROXY) : process.env.TRUST_PROXY);
app.use((_, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  next();
});
// Webhook de Instagram: público (lo llama Meta) y con el cuerpo crudo para verificar la firma; va antes de express.json.
app.use("/webhooks/instagram", createInstagramWebhookRouter({ verifyChallenge: ig.verifyChallenge, receiveWebhook: ig.receiveWebhook }));
app.use(express.json({ limit: "20mb" }));

// Autenticación: todo /api pide sesión salvo /api/auth/login. Los permisos por rol están en src/auth.js.
const users = createUserStore();
const auth = createAuth({
  users,
  sessions: createSessionStore(),
  ipThrottle: createThrottle({ max: 20 }),
  userThrottle: createThrottle({ max: 5 }),
});
app.use("/api", auth.csrf);
app.use("/api/auth", auth.authRouter);
app.use("/api", auth.authenticate, auth.authorize);
app.use("/api/users", auth.usersRouter);

const publicCfg = () => publicConfig(getConfig());
const profileSummary = (p) => (({ me, stats, pairs, vocabulary }) => ({ me, stats, pairs, vocabulary }))(p || {});
// Estilo de cada contacto: propio (con su resumen) o null si usa el general.
const contactStyles = () => {
  const cfg = getConfig();
  const ids = [...cfg.contacts.map((c) => c.number), ...(cfg.groups?.list ?? []).map((g) => g.id)];
  return Object.fromEntries(ids.map((id) => {
    const own = styles.forContact(id).loadProfile();
    return [id, own ? profileSummary(own) : null];
  }));
};
// Lo mismo para el mundo Instagram (sus contactos y su estilo propio).
const instagramSnapshot = () => {
  const cfg = ig.igConfig();
  return {
    connection: ig.state.connection, username: ig.state.username, error: ig.state.error, log: ig.state.log,
    config: publicInstagramConfig(cfg), allowedWords: ig.allowlist.list(), unknown: ig.unknownInbox.list(),
    profile: profileSummary(ig.styleFiles.loadProfile()),
    contactStyles: Object.fromEntries(cfg.contacts.map((c) => {
      const own = ig.styles.forContact(c.number).loadProfile();
      return [c.number, own ? profileSummary(own) : null];
    })),
  };
};
// El QR vincula la cuenta de WhatsApp: solo lo ve un admin.
const snapshot = (user) => ({ connection: state.connection, qr: can(user?.role, "admin") ? state.qr : null, log: state.log, config: publicCfg(), allowedWords: allowlist.list(), unknown: unknownInbox.list(), profile: profileSummary(styleFiles.loadProfile()), contactStyles: contactStyles(), instagram: instagramSnapshot() });

app.get("/api/state", (req, res) => res.json(snapshot(req.user)));
app.get("/api/events", (req, res) => {
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  // Si la sesión se cierra o el usuario se borra, el canal en vivo se corta en el próximo envío.
  const send = () => {
    const user = auth.currentUser(req);
    if (!user) { events.off("update", send); ig.events.off("update", send); return res.end(); }
    res.write(`data: ${JSON.stringify(snapshot(user))}\n\n`);
  };
  send();
  events.on("update", send);
  ig.events.on("update", send);
  req.on("close", () => { events.off("update", send); ig.events.off("update", send); });
});

app.put("/api/config", (req, res) => {
  updateConfig(withoutMaskedKey(req.body, getConfig().provider));
  events.emit("update");
  res.json(publicCfg());
});
app.post("/api/contacts/:number/paused", (req, res) => { setContactPaused(req.params.number, !!req.body.paused); res.json(publicCfg()); });
app.post("/api/logout", async (_, res) => { await logoutBot(); res.json({ ok: true }); });
app.post("/api/reconnect", async (_, res) => { await reconnectBot(); res.json({ ok: true }); });

app.post("/api/style/participants", (req, res) => res.json(participants(parseText(req.body.text || ""))));
app.post("/api/style/import", (req, res) => {
  const msgs = parseText(req.body.text || "");
  if (!msgs.some((m) => m.who === req.body.me)) return res.status(400).json({ error: "No encontré mensajes de esa persona" });
  // Con `contact`, el estilo queda solo para ese contacto; sin él, es el general.
  const target = req.body.contact ? styles.forContact(req.body.contact) : styleFiles;
  target.saveProfile(buildProfile(msgs, req.body.me, req.body.lastN));
  events.emit("update");
  res.json({ ok: true });
});
app.get("/api/about", (_, res) => res.json({ text: styleFiles.readAbout() }));
app.put("/api/about", (req, res) => { styleFiles.writeAbout(req.body.text); res.json({ ok: true }); });
app.get("/api/groups", async (_, res) => {
  try { res.json(await listGroups()); }
  catch (e) { res.status(e instanceof NotConnectedError ? 409 : 502).json({ error: e.message }); }
});
app.get("/api/contacts/:number/notes", (req, res) => res.json({ text: styles.readNotes(req.params.number) }));
app.put("/api/contacts/:number/notes", (req, res) => { styles.writeNotes(req.params.number, req.body.text); res.json({ ok: true }); });
app.delete("/api/contacts/:number/style", (req, res) => { styles.deleteContactStyle(req.params.number); events.emit("update"); res.json({ ok: true }); });

const realProvider = (override) => resolveProvider(getConfig().provider, override);
app.post("/api/llm/models", async (req, res) => {
  try { res.json({ models: await listModels(realProvider(req.body)) }); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post("/api/llm/test", async (req, res) => {
  try { res.json({ reply: await chat(realProvider(req.body),"Respondé en una sola frase corta.", [{ role: "user", content: "Decime hola." }]) }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

app.use("/api/simulate", createSimulateRouter({ getConfig, respond: reply }));
app.use("/api/contacts", contactsRouter);
app.use("/api/vocabulary", createVocabularyRouter({ onChange: () => events.emit("update") }));
app.use("/api/unknown", createUnknownRouter({
  service: unknownInbox,
  greeter: greeterStore,
  test: (text) => greet([text]),
  onChange: () => events.emit("update"),
}));

app.use("/api/instagram", createInstagramRouter({ ig }));

app.use(express.static("web/dist"));
const PORT = process.env.PORT || 3001;
// Por defecto solo acepta conexiones de esta máquina. Para publicarlo, ponelo detrás de un proxy con HTTPS
// (y HOST=127.0.0.1), o usá HOST=0.0.0.0 si el proxy está en otra máquina.
const HOST = process.env.HOST || "127.0.0.1";
if (!users.count()) console.warn("⚠️  No hay usuarios del panel. Creá el primero con: npm run user -- <usuario> admin");
// WhatsApp arranca recién cuando el puerto quedó tomado: si ya hay otra instancia corriendo, esta se va
// sin conectarse (dos instancias con la misma sesión se la pisan entre sí: error 440 y desconexiones).
app.listen(PORT, HOST, () => {
  console.log(`Panel API en http://${HOST}:${PORT}`);
  startBot().catch((e) => console.error(e));
  ig.startInstagram().catch((e) => console.error(e));
}).on("error", (e) => {
  if (e.code !== "EADDRINUSE") throw e;
  console.error(`El puerto ${PORT} ya está en uso: hay otra instancia del bot corriendo. Cerrala (lsof -i :${PORT}) y volvé a arrancar.`);
  process.exit(1);
});

// Al apagar (Ctrl+C, o `--watch` reiniciando) se cierra el socket sin desvincular: evita que la conexión
// vieja quede viva y le "robe" la sesión a la nueva (error 440).
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => { stopBot(); ig.stopInstagram(); setTimeout(() => process.exit(0), 300); });
