import { Router } from "express";
import { simulateTurn, simulateFollowUp, InvalidSimulationInput } from "../simulator.js";

// deps: { getConfig, respond } (se conectan en server.js).
// `contact` (opcional): número del contacto cuyo estilo se prueba; sin él, el estilo general.
const contactOf = (c) => (typeof c === "string" && /^\d+$/.test(c) ? c : undefined);

export function createSimulateRouter(deps) {
  const router = Router();

  const handler = (run) => async (req, res) => {
    try {
      res.json(await run(req.body ?? {}));
    } catch (e) {
      res.status(e instanceof InvalidSimulationInput ? 400 : 502).json({ error: e.message });
    }
  };

  router.post("/", handler(({ messages, contact }) => simulateTurn(messages, deps, contactOf(contact))));
  router.post("/follow-up", handler(({ messages, attempt, contact }) => simulateFollowUp(messages, attempt, deps, contactOf(contact))));

  return router;
}
