// API del panel de UNA cuenta: estado, config, estilo, simulador, bandeja, Instagram… Todo opera sobre el tenant
// del usuario logueado (src/tenant.js), así una cuenta nunca ve ni toca los datos de otra.
// Se monta en /api después de la autenticación (src/routes/auth.js).
import { Router } from "express";
import { parseText, participants, buildProfile } from "../style.js";
import { chat, listModels } from "../llm.js";
import { createSimulateRouter } from "./simulate.js";
import { createContactsRouter } from "./contacts.js";
import { createVocabularyRouter } from "./vocabulary.js";
import { createUnknownRouter } from "./unknown.js";
import { createInstagramRouter } from "./instagram.js";
import { createTemporalRouter } from "./temporal-routes.js";
import { publicConfig, withoutMaskedKey, resolveProvider } from "../provider-config.js";
import { publicInstagramConfig } from "../instagram-config.js";
import { parsePersona, formatPersona } from "../persona.js";
import { NotConnectedError } from "../adapters/whatsapp.js";

const profileSummary = (p) => (({ me, stats, pairs, vocabulary }) => ({ me, stats, pairs, vocabulary }))(p || {});

export function createPanelRouter(tenant) {
  const { wa, ig, config } = tenant;
  const { getConfig, updateConfig } = config;
  const router = Router();
  const emit = () => wa.events.emit("update");

  const publicCfg = () => publicConfig(getConfig());
  // Estilo de cada contacto: propio (con su resumen) o null si usa el general.
  const contactStyles = () => {
    const cfg = getConfig();
    const ids = [...cfg.contacts.map((c) => c.number), ...(cfg.groups?.list ?? []).map((g) => g.id)];
    return Object.fromEntries(ids.map((id) => {
      const own = wa.styles.forContact(id).loadProfile();
      return [id, own ? profileSummary(own) : null];
    }));
  };
  // Lo mismo para el mundo Instagram (sus contactos y su estilo propio).
  const instagramSnapshot = () => {
    const cfg = ig.igConfig();
    return {
      connection: ig.state.connection, username: ig.state.username, error: ig.state.error, log: ig.state.log,
      config: publicInstagramConfig(cfg), allowedWords: ig.allowlist.list(), unknown: ig.unknownInbox.list(),
      deliveries: ig.deliveries.list(),
      profile: profileSummary(ig.styleFiles.loadProfile()),
      webhookPath: `/webhooks/instagram/${tenant.userId}`,
      contactStyles: Object.fromEntries(cfg.contacts.map((c) => {
        const own = ig.styles.forContact(c.number).loadProfile();
        return [c.number, own ? profileSummary(own) : null];
      })),
    };
  };
  const snapshot = () => ({
    connection: wa.state.connection, qr: wa.state.qr, log: wa.state.log, config: publicCfg(),
    allowedWords: wa.allowlist.list(), unknown: wa.unknownInbox.list(), profile: profileSummary(wa.styleFiles.loadProfile()),
    contactStyles: contactStyles(), instagram: instagramSnapshot(),
  });

  // Abrir el panel arranca el bot de WhatsApp de la cuenta (si no tiene sesión, aparece el QR).
  router.use((_req, _res, next) => { tenant.start(); next(); });

  router.get("/state", (_, res) => res.json(snapshot()));
  router.get("/events", (req, res) => {
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    // El canal se corta cuando vence el access token: el panel lo renueva y vuelve a abrirlo.
    const expiresAt = (req.user?.exp ?? Infinity) * 1000;
    const close = () => { wa.events.off("update", send); ig.events.off("update", send); clearTimeout(timer); };
    const send = () => {
      if (Date.now() >= expiresAt) { close(); return res.end(); }
      res.write(`data: ${JSON.stringify(snapshot())}\n\n`);
    };
    const timer = Number.isFinite(expiresAt) ? setTimeout(() => { close(); res.end(); }, Math.max(0, expiresAt - Date.now())) : null;
    send();
    wa.events.on("update", send);
    ig.events.on("update", send);
    req.on("close", close);
  });

  router.put("/config", (req, res) => {
    updateConfig(withoutMaskedKey(req.body, getConfig().provider));
    emit();
    res.json(publicCfg());
  });
  router.post("/contacts/:number/paused", (req, res) => { wa.setContactPaused(req.params.number, !!req.body.paused); res.json(publicCfg()); });
  router.post("/logout", async (_, res) => { await wa.logout(); res.json({ ok: true }); });
  router.post("/reconnect", async (_, res) => { await wa.reconnect(); res.json({ ok: true }); });

  const handle = (fn) => (req, res) => { try { res.json(fn(req)); } catch (e) { res.status(400).json({ error: e.message }); } };
  router.post("/style/participants", (req, res) => res.json(participants(parseText(req.body.text || ""))));
  router.post("/style/import", handle((req) => {
    const msgs = parseText(req.body.text || "");
    if (!msgs.some((m) => m.who === req.body.me)) throw new Error("No encontré mensajes de esa persona");
    // Con `contact`, el estilo queda solo para ese contacto; sin él, es el general.
    const target = req.body.contact ? wa.styles.forContact(req.body.contact) : wa.styleFiles;
    target.saveProfile(buildProfile(msgs, req.body.me, req.body.lastN));
    emit();
    return { ok: true };
  }));
  router.get("/about", (_, res) => {
    const text = wa.styleFiles.readAbout();
    res.json({ text, fields: parsePersona(text) });
  });
  router.put("/about", (req, res) => {
    const text = req.body?.fields ? formatPersona(req.body.fields) : String(req.body?.text ?? "");
    wa.styleFiles.writeAbout(text);
    res.json({ ok: true, text, fields: parsePersona(text) });
  });
  router.get("/groups", async (_, res) => {
    try { res.json(await wa.listGroups()); }
    catch (e) { res.status(e instanceof NotConnectedError ? 409 : 502).json({ error: e.message }); }
  });
  router.get("/contacts/:number/notes", handle((req) => ({ text: wa.styles.readNotes(req.params.number) })));
  router.put("/contacts/:number/notes", handle((req) => { wa.styles.writeNotes(req.params.number, req.body.text); return { ok: true }; }));
  router.get("/contacts/:number/memory", handle((req) => ({ facts: wa.styles.readMemory(req.params.number) })));
  router.put("/contacts/:number/memory", handle((req) => ({ facts: wa.styles.writeMemory(req.params.number, req.body?.facts) })));
  router.delete("/contacts/:number/memory", handle((req) => ({ facts: wa.styles.writeMemory(req.params.number, []) })));
  router.delete("/contacts/:number/style", handle((req) => { wa.styles.deleteContactStyle(req.params.number); emit(); return { ok: true }; }));

  // Modelo: se prueba con lo que manda el panel sobre lo guardado (la API key real nunca sale del servidor).
  const realProvider = (override) => resolveProvider(getConfig().provider, override);
  router.post("/llm/models", async (req, res) => {
    try { res.json({ models: await listModels(realProvider(req.body)) }); } catch (e) { res.status(400).json({ error: e.message }); }
  });
  router.post("/llm/test", async (req, res) => {
    try { res.json({ reply: await chat(realProvider(req.body), "Respondé en una sola frase corta.", [{ role: "user", content: "Decime hola." }]) }); }
    catch (e) { res.status(400).json({ error: e.message }); }
  });

  router.use(createTemporalRouter({ styles: wa.styles, eventsStore: wa.eventsStore, emotionsStore: wa.emotionsStore, getConfig, onChange: emit }));
  router.use("/simulate", createSimulateRouter({ getConfig, respond: wa.reply }));
  router.use("/contacts", createContactsRouter({ verifyNumber: wa.verifyNumber }));
  router.use("/vocabulary", createVocabularyRouter({ allowlist: wa.allowlist, onChange: emit }));
  router.use("/unknown", createUnknownRouter({
    service: wa.unknownInbox,
    greeter: wa.greeterStore,
    test: (text) => wa.greet([text]),
    onChange: emit,
  }));
  router.use("/instagram", createInstagramRouter({ ig }));

  return router;
}
