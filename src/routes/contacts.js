import { Router } from "express";
import { NotConnectedError } from "../adapters/whatsapp.js";

// POST /api/contacts/verify { number } → { valid, exists, jid, suggestion }
// deps: { verifyNumber } del bot de WhatsApp del usuario.
export function createContactsRouter({ verifyNumber }) {
  const router = Router();
  router.post("/verify", async (req, res) => {
    const number = String(req.body?.number ?? "").replace(/\D/g, "");
    try {
      res.json(await verifyNumber(number));
    } catch (e) {
      res.status(e instanceof NotConnectedError ? 409 : 502).json({ error: e.message });
    }
  });
  return router;
}
