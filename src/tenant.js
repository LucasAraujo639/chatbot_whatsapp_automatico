// Todo lo de una cuenta: sus documentos (caché del store), su config, su bot de WhatsApp, su bot de Instagram
// y la API del panel que opera sobre ellos. Lo crea y lo guarda src/tenants.js, uno por usuario.
import { createDocStore } from "./adapters/doc-store.js";
import { hasStoredSession } from "./adapters/wa-auth-docs.js";
import { createConfig } from "./config.js";
import { createWhatsAppBot } from "./bot.js";
import { createInstagramBot } from "./instagram-bot.js";
import { createPanelRouter } from "./routes/panel.js";
import { createInstagramWebhookRouter } from "./routes/instagram-webhook.js";

/**
 * @param {{ userId: string, client: object, cipher?: object, docs?: object, chat?: Function, connect?: boolean }} opts
 *   `docs` permite pasar un doc-store ya armado (tests: createMemoryDocStore). Con `connect: false` los bots
 *   nunca se conectan (tests: nada sale a WhatsApp ni a Instagram).
 */
export async function createTenant({ userId, client, cipher, docs, chat, connect = true }) {
  docs ??= createDocStore({ client, userId, onError: (e) => console.error(`[store ${userId}] ${e.message}`) });
  await docs.hydrate();

  const config = createConfig({ docs, cipher });
  const wa = createWhatsAppBot({ docs, config, ...(chat && { chat }) });
  const ig = createInstagramBot({ docs, config, ...(chat && { chat }) });
  let router = null, webhookRouter = null, waStarted = false, igStarted = false;

  const tenant = {
    userId, docs, config, wa, ig,
    /** API del panel de esta cuenta (todo /api salvo auth y usuarios). */
    get router() { return (router ??= createPanelRouter(tenant)); },
    /** Webhook de Instagram de esta cuenta (lo llama Meta, sin sesión). */
    get webhookRouter() { return (webhookRouter ??= createInstagramWebhookRouter({ verifyChallenge: ig.verifyChallenge, receiveWebhook: ig.receiveWebhook })); },
    /** Hay una sesión de WhatsApp vinculada o un token de Instagram: vale la pena arrancar al iniciar el servidor. */
    isLinked: () => hasStoredSession(docs) || ig.isConfigured(),
    /**
     * Arranca los bots. Con `onlyIfLinked` (arranque del servidor) WhatsApp solo se conecta si ya hay una sesión
     * vinculada; sin eso (el dueño abrió el panel) también arranca sin sesión, para mostrar el QR.
     */
    async start({ onlyIfLinked = false } = {}) {
      if (!connect) return;
      if (!waStarted && (!onlyIfLinked || hasStoredSession(docs))) { waStarted = true; wa.start().catch((e) => console.error(e)); }
      if (!igStarted && ig.isConfigured()) { igStarted = true; ig.startInstagram().catch((e) => console.error(e)); }
    },
    /** Corta las conexiones (sin desvincular) y espera a que todo quede guardado en el store. */
    async stop() {
      wa.stop();
      ig.stopInstagram();
      waStarted = igStarted = false;
      await docs.flush();
    },
  };
  return tenant;
}
