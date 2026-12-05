import { Router } from "express";

// API de la bandeja de entregas de packs (/api/instagram/deliveries/*).
export function createDeliveriesRouter({ service, onChange = () => {} }) {
  const router = Router();
  const handle = (fn) => async (req, res) => {
    try {
      res.json(await fn(req));
    } catch (e) {
      res.status(e.status || 400).json({ error: e.message });
    }
  };

  router.get("/", (_, res) => res.json(service.list()));
  router.post("/send", handle(async (req) => {
    const entry = await service.sendManual(req.body);
    onChange();
    return entry;
  }));
  router.post("/:id/approve", handle(async (req) => {
    const entry = await service.approve(req.params.id, req.body);
    onChange();
    return entry;
  }));
  router.post("/:id/reject", handle((req) => {
    const entry = service.reject(req.params.id, req.body);
    onChange();
    return entry;
  }));
  router.delete("/:id", handle((req) => {
    service.remove(req.params.id);
    onChange();
    return { ok: true };
  }));

  return router;
}
