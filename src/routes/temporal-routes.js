// Rutas reutilizables de contexto temporal por red (WhatsApp en /api/*, Instagram en /api/instagram/*, y futuras redes):
// expone episodios por contacto, agenda pendiente por contacto y "Tu semana / hoy" sin duplicar handlers.
import { Router } from "express";
import { DEFAULT_TIMEZONE, localDateTime } from "../time-context.js";

export function createTemporalRouter({ styles, eventsStore, emotionsStore, getConfig, onChange = () => {} }) {
  const router = Router();
  const handle = (fn) => (req, res) => {
    try { res.json(fn(req)); } catch (e) { res.status(400).json({ error: e.message }); }
  };
  const todayKey = () => localDateTime(Date.now(), getConfig().timezone || DEFAULT_TIMEZONE).dateKey;

  // Novedades temporales propias de la semana en esta red ("Tu semana / hoy")
  router.get("/about/week", handle(() => ({ items: styles.readOwnerWeek(todayKey()) })));
  router.put("/about/week", handle((req) => {
    const raw = req.body?.items ?? req.body?.text ?? [];
    const items = styles.writeOwnerWeek(raw, todayKey());
    onChange();
    return { ok: true, items };
  }));
  router.delete("/about/week", handle(() => {
    const items = styles.writeOwnerWeek([], todayKey());
    onChange();
    return { ok: true, items };
  }));

  // Episodios recientes con fecha de un contacto
  router.get("/contacts/:id/episodes", handle((req) => ({
    episodes: styles.readEpisodes(req.params.id, todayKey()),
  })));
  router.put("/contacts/:id/episodes", handle((req) => {
    const episodes = styles.writeEpisodes(req.params.id, req.body?.episodes ?? [], todayKey());
    onChange();
    return { episodes };
  }));
  router.delete("/contacts/:id/episodes", handle((req) => {
    const episodes = styles.writeEpisodes(req.params.id, [], todayKey());
    onChange();
    return { episodes };
  }));

  // Agenda proactiva pendiente/diferida de un contacto
  router.get("/contacts/:id/events", handle((req) => ({
    events: eventsStore ? eventsStore.get(req.params.id) : [],
  })));
  router.delete("/contacts/:id/events", handle((req) => {
    const events = eventsStore ? eventsStore.clear(req.params.id) : [];
    onChange();
    return { events };
  }));

  // Estado emocional (6 indicadores 0–100) persistido por contacto
  router.get("/contacts/:id/emotions", handle((req) => ({
    state: emotionsStore ? emotionsStore.get(req.params.id) : null,
  })));
  router.put("/contacts/:id/emotions", handle((req) => {
    const state = emotionsStore ? emotionsStore.patch(req.params.id, req.body?.state ?? req.body ?? {}) : null;
    onChange();
    return { state };
  }));
  router.delete("/contacts/:id/emotions", handle((req) => {
    const state = emotionsStore ? emotionsStore.reset(req.params.id) : null;
    onChange();
    return { state };
  }));

  return router;
}
