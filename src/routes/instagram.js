import { Router } from "express";
import { parseChatExport, participants, buildProfile } from "../style.js";
import { createSimulateRouter } from "./simulate.js";
import { createUnknownRouter } from "./unknown.js";
import { createVocabularyRouter } from "./vocabulary.js";
import { publicInstagramConfig, withoutMaskedSecrets } from "../instagram-config.js";

// API del panel para el mundo Instagram (/api/instagram/*). Mismas rutas que usa el panel de WhatsApp,
// pero sobre la config, contactos, estilo y bandeja de Instagram. Todo llega por `ig` (src/instagram-bot.js).
export function createInstagramRouter({ ig, onChange = () => {} }) {
  const router = Router();
  const publicCfg = () => publicInstagramConfig(ig.igConfig());
  const changed = () => { ig.events.emit("update"); onChange(); };

  router.put("/config", (req, res) => {
    const before = ig.igConfig();
    ig.igUpdate(withoutMaskedSecrets(req.body));
    const after = ig.igConfig();
    // Cambió algo de la conexión: se vuelve a validar el token.
    if (["accessToken", "apiVersion"].some((k) => before[k] !== after[k])) ig.reconnectInstagram().catch(() => {});
    changed();
    res.json(publicCfg());
  });
  router.post("/reconnect", async (_, res) => { await ig.reconnectInstagram(); res.json({ ok: true }); });
  router.post("/contacts/:id/paused", (req, res) => { ig.setContactPaused(req.params.id, !!req.body.paused); res.json(publicCfg()); });

  const handle = (fn) => (req, res) => { try { res.json(fn(req)); } catch (e) { res.status(400).json({ error: e.message }); } };
  router.get("/contacts/:id/notes", handle((req) => ({ text: ig.styles.readNotes(req.params.id) })));
  router.put("/contacts/:id/notes", handle((req) => { ig.styles.writeNotes(req.params.id, req.body.text); return { ok: true }; }));
  router.delete("/contacts/:id/style", handle((req) => { ig.styles.deleteContactStyle(req.params.id); changed(); return { ok: true }; }));

  router.get("/about", (_, res) => res.json({ text: ig.styleFiles.readAbout() }));
  router.put("/about", (req, res) => { ig.styleFiles.writeAbout(req.body.text); res.json({ ok: true }); });

  // Entrenamiento: acepta el export de Instagram (JSON) o un chat de WhatsApp (.txt).
  const parse = (text) => { try { return parseChatExport(text || ""); } catch { return []; } };
  router.post("/style/participants", (req, res) => res.json(participants(parse(req.body.text))));
  router.post("/style/import", handle((req) => {
    const msgs = parse(req.body.text);
    if (!msgs.some((m) => m.who === req.body.me)) throw new Error("No encontré mensajes de esa persona");
    const target = req.body.contact ? ig.styles.forContact(req.body.contact) : ig.styleFiles;
    target.saveProfile(buildProfile(msgs, req.body.me, req.body.lastN));
    changed();
    return { ok: true };
  }));

  router.use("/simulate", createSimulateRouter({ getConfig: ig.igConfig, respond: ig.reply }));
  router.use("/vocabulary", createVocabularyRouter({ allowlist: ig.allowlist, onChange: changed }));
  router.use("/unknown", createUnknownRouter({
    service: ig.unknownInbox,
    greeter: ig.greeterStore,
    test: (text) => ig.greet([text]),
    onChange: changed,
  }));

  return router;
}
