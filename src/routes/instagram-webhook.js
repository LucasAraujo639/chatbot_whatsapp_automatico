import express, { Router } from "express";

// Webhook de Instagram: lo llama Meta, sin sesión del panel. Se monta ANTES de express.json y de la auth,
// con el cuerpo crudo, porque la firma (X-Hub-Signature-256) se calcula sobre los bytes exactos.
// deps: { verifyChallenge(query) => string|null, receiveWebhook(rawBody, signature) => boolean }
export function createInstagramWebhookRouter({ verifyChallenge, receiveWebhook }) {
  const router = Router();

  router.get("/", (req, res) => {
    const challenge = verifyChallenge(req.query);
    if (challenge === null) return res.sendStatus(403);
    res.type("text/plain").send(challenge);
  });

  router.post("/", express.raw({ type: "*/*", limit: "1mb" }), (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!receiveWebhook(body, req.get("x-hub-signature-256"))) return res.sendStatus(403);
    res.sendStatus(200); // Meta reintenta si no contestamos rápido: el mensaje se procesa en segundo plano
  });

  return router;
}
