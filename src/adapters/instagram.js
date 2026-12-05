// Adaptador de Instagram (API oficial de Meta, "Instagram API con login de Instagram"): recibe los webhooks,
// los traduce al formato neutro del núcleo (IncomingMessage) e implementa el puerto Messenger con la Graph API.
// Acá no hay reglas de negocio: qué contestar y cuándo lo decide src/conversation.js.
import crypto from "node:crypto";

const GRAPH = "https://graph.instagram.com";
// "API de Instagram con inicio de sesión unificado": token de usuario del sistema (EAA…) contra graph.facebook.com.
// `/me` es el usuario del sistema, así que la cuenta sale de /me/assigned_instagram_accounts y se usa su id.
const GRAPH_UNIFIED = "https://graph.facebook.com";
export const isUnifiedToken = (token) => typeof token === "string" && token.startsWith("EAA");
const TYPING_REFRESH_MS = 15000;           // Instagram apaga "escribiendo…" solo a los ~20 s
export const WINDOW_MS = 24 * 60 * 60 * 1000; // Instagram solo deja escribirle a alguien hasta 24 h después de su último mensaje
const ECHO_WINDOW_MS = 60000;              // un eco con el mismo texto que el bot acaba de mandar es del bot
const TOKEN_REFRESH_EVERY_MS = 7 * 24 * 60 * 60 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class InstagramNotConnectedError extends Error {
  constructor(detail) { super(`Instagram no está conectado${detail ? `: ${detail}` : " (revisá el token en Ajustes)"}`); }
}
export class OutsideWindowError extends Error {
  constructor() { super("Pasaron más de 24 h desde el último mensaje de esa persona: Instagram no deja escribirle hasta que vuelva a escribir"); }
}

/** Firma `X-Hub-Signature-256` de Meta: HMAC-SHA256 del cuerpo crudo con el app secret. */
export function isValidSignature(rawBody, signature, appSecret) {
  if (!appSecret || typeof signature !== "string" || !signature.startsWith("sha256=")) return false;
  const expected = Buffer.from("sha256=" + crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex"));
  const got = Buffer.from(signature);
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

/** Respuesta a la suscripción del webhook (GET): devuelve el challenge o null si el token no coincide. */
export function verifyChallenge(query, verifyToken) {
  if (!verifyToken || query["hub.mode"] !== "subscribe" || query["hub.verify_token"] !== verifyToken) return null;
  return String(query["hub.challenge"] ?? "");
}

/**
 * @param {object} deps
 * @param {() => object} deps.getConfig           Vista de config de Instagram (accessToken, accountId, apiVersion, appSecret…).
 * @param {(patch: object) => void} deps.updateConfig
 * @param {(msg: import("../conversation.js").IncomingMessage) => void} deps.onMessage
 */
export function createInstagramAdapter({
  getConfig,
  updateConfig = () => {},
  onMessage,
  onConnection = () => {},   // (status, info) => void
  log = () => {},
  fetch: http = globalThis.fetch,
  now = Date.now,
  wait = sleep,
}) {
  let connection = "closed", accountId = "", refreshTimer = null;
  const lastIncomingAt = new Map(); // igsid -> último mensaje de la persona (ventana de 24 h)
  const usernames = new Map();      // igsid -> @usuario (cache para mostrarlo en el panel)
  const sentIds = new Set();        // ids de mensajes que mandó el bot
  const pendingEchoes = [];         // { to, text, at }: enviados cuyo eco puede llegar antes que el id
  const logError = (e) => log("error", String(e.message || e));

  const url = (p, params = {}) => {
    const { apiVersion = "v23.0", accessToken } = getConfig();
    const u = new URL(`${unified() ? GRAPH_UNIFIED : GRAPH}/${apiVersion}/${p}`);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    u.searchParams.set("access_token", accessToken ?? "");
    return u;
  };
  async function graph(p, { method = "GET", body, params } = {}) {
    const res = await http(url(p, params), {
      method,
      ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(data.error?.message || `Instagram respondió ${res.status}`);
    return data;
  }

  const setConn = (c, info = {}) => { connection = c; onConnection(c, info); };
  const unified = () => isUnifiedToken(getConfig().accessToken);
  // Con login de Instagram se escribe como /me; con el unificado, /me es el usuario del sistema.
  const messagesPath = () => (unified() ? `${accountId}/messages` : "me/messages");

  // Login unificado: elige la cuenta de Instagram asignada y la suscribe a los webhooks de mensajes
  // (en este modo la suscripción se hace por API; sin esto Meta no manda los DMs).
  async function connectUnified() {
    const { data = [] } = await graph("me/assigned_instagram_accounts", { params: { fields: "id,username" } });
    if (!data.length) throw new Error("El token no tiene ninguna cuenta de Instagram asignada");
    const saved = getConfig().accountId;
    const account = data.find((a) => String(a.id) === saved) ?? data[0];
    accountId = String(account.id);
    try {
      await graph(`${accountId}/subscribed_apps`, { method: "POST", params: { subscribed_fields: "messages" } });
    } catch (e) {
      log("error", `Instagram: no se pudo suscribir la cuenta a los mensajes (${e.message}). Sin esto no llegan los DMs.`);
    }
    return { username: account.username ?? "" };
  }

  async function connectInstagramLogin() {
    await refreshTokenIfOld();
    const me = await graph("me", { params: { fields: "user_id,username" } });
    accountId = String(me.user_id ?? me.id ?? "");
    return { username: me.username ?? "" };
  }

  // Valida el token y averigua la cuenta. Sin token queda "closed" (Instagram desactivado).
  async function start() {
    clearTimeout(refreshTimer);
    if (!getConfig().accessToken) { accountId = ""; return setConn("closed", { error: "Falta el token de acceso" }); }
    setConn("connecting");
    try {
      const { username } = unified() ? await connectUnified() : await connectInstagramLogin();
      const cfg = getConfig();
      if (cfg.accountId !== accountId || cfg.username !== username) updateConfig({ accountId, username });
      setConn("open", { username });
      log("info", `Conectado a Instagram como @${username}${unified() ? " (login unificado)" : ""}`);
    } catch (e) {
      setConn("closed", { error: e.message });
      log("error", `Instagram: ${e.message}`);
    }
    // Se revalida una vez por día. Con login de Instagram el token vence a los 60 días y se renueva si tiene más de
    // una semana; el del login unificado (usuario del sistema) dura lo que diga la configuración de Meta.
    refreshTimer = setTimeout(() => start().catch(logError), 24 * 60 * 60 * 1000);
    refreshTimer.unref?.();
  }

  async function refreshTokenIfOld() {
    const { tokenRefreshedAt = 0 } = getConfig();
    if (now() - tokenRefreshedAt < TOKEN_REFRESH_EVERY_MS) return;
    const u = new URL(`${GRAPH}/refresh_access_token`);
    u.searchParams.set("grant_type", "ig_refresh_token");
    u.searchParams.set("access_token", getConfig().accessToken);
    const res = await http(u);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      log("info", `No se pudo renovar el token de Instagram (${data.error?.message || res.status}); se sigue usando el actual.`);
      return;
    }
    updateConfig({ accessToken: data.access_token, tokenRefreshedAt: now() });
    log("info", "Token de Instagram renovado");
  }

  function stop() { clearTimeout(refreshTimer); setConn("closed"); }

  // Eco de algo que mandó el bot (por id, o por texto si el eco llegó antes de que la API devolviera el id).
  function isBotEcho(mid, to, text) {
    if (sentIds.has(mid)) return true;
    const cutoff = now() - ECHO_WINDOW_MS;
    while (pendingEchoes.length && pendingEchoes[0].at < cutoff) pendingEchoes.shift();
    const i = pendingEchoes.findIndex((p) => p.to === to && p.text === text);
    if (i < 0) return false;
    pendingEchoes.splice(i, 1);
    sentIds.add(mid);
    return true;
  }

  async function usernameOf(igsid) {
    if (usernames.has(igsid)) return usernames.get(igsid);
    if (connection !== "open") return "";
    try {
      const { username = "" } = await graph(igsid, { params: { fields: "username" } });
      usernames.set(igsid, username);
      return username;
    } catch { return ""; }
  }

  // Traduce un evento `messaging` del webhook. Acepta texto y/o imágenes adjuntas (ej. capturas de comprobantes).
  async function translate(ev) {
    const m = ev.message;
    if (!m || m.is_deleted || m.is_unsupported) return null;
    const text = typeof m.text === "string" ? m.text.trim() : "";
    const attachments = (Array.isArray(m.attachments) ? m.attachments : [])
      .filter((a) => a?.type === "image" && a?.payload?.url)
      .map((a) => ({ type: "image", url: String(a.payload.url) }));
    if (!text && !attachments.length) return null;
    const echo = !!m.is_echo;
    const other = String(echo ? ev.recipient?.id : ev.sender?.id ?? "");
    if (!other) return null;
    if (echo && isBotEcho(m.mid, other, text)) return null;
    if (!echo) lastIncomingAt.set(other, Number(ev.timestamp) || now());
    const username = await usernameOf(other);
    return {
      phones: [other],
      address: other,
      text,
      ...(attachments.length && { attachments }),
      ref: m.mid,
      id: m.mid,
      fromOwner: echo,
      pushName: echo ? "" : username,
      senderLabel: username ? `@${username}` : `Instagram ${other}`,
    };
  }

  /** Cuerpo de un POST del webhook (ya verificada la firma). */
  async function handleWebhook(payload) {
    if (payload?.object !== "instagram") return;
    for (const entry of payload.entry ?? []) {
      for (const ev of entry.messaging ?? []) {
        try {
          const msg = await translate(ev);
          if (msg) await onMessage(msg);
        } catch (e) { logError(e); }
      }
    }
  }

  const requireOpen = () => { if (connection !== "open") throw new InstagramNotConnectedError(); };
  const insideWindow = (igsid) => now() - (lastIncomingAt.get(igsid) ?? 0) < WINDOW_MS;

  /** @type {import("../conversation.js").Messenger} */
  const messenger = {
    windowMs: WINDOW_MS,
    isConnected: () => connection === "open",
    canInitiate: (igsid) => !lastIncomingAt.has(String(igsid)) || insideWindow(String(igsid)),
    addressFor: (igsid) => String(igsid),
    async showTyping(igsid, ms) {
      requireOpen();
      for (let left = ms; left > 0; left -= TYPING_REFRESH_MS) {
        await graph(messagesPath(), { method: "POST", body: { recipient: { id: igsid }, sender_action: "typing_on" } }).catch(() => {});
        await wait(Math.min(left, TYPING_REFRESH_MS));
      }
    },
    // Si viene `quoted` (mid de un mensaje del hilo), se cita con `reply_to`. Si Meta lo rechaza
    // (mensaje borrado, vencido o no citable), se reintenta una vez en el hilo sin citar para no perder el envío.
    async send(igsid, text, { quoted } = {}) {
      requireOpen();
      if (lastIncomingAt.has(igsid) && !insideWindow(igsid)) throw new OutsideWindowError();
      const pending = { to: String(igsid), text, at: now() };
      pendingEchoes.push(pending); // antes de enviar: el eco puede llegar antes que la respuesta de la API
      const baseBody = { recipient: { id: igsid }, message: { text } };
      try {
        let r;
        if (quoted) {
          try {
            r = await graph(messagesPath(), { method: "POST", body: { ...baseBody, reply_to: { mid: String(quoted) } } });
          } catch (e) {
            log("info", `Instagram no aceptó citar el mensaje (${e.message}); reintento sin cita.`);
            r = await graph(messagesPath(), { method: "POST", body: baseBody });
          }
        } else {
          r = await graph(messagesPath(), { method: "POST", body: baseBody });
        }
        if (r.message_id) sentIds.add(r.message_id);
      } catch (e) {
        const i = pendingEchoes.indexOf(pending);
        if (i >= 0) pendingEchoes.splice(i, 1);
        throw e;
      }
    },
    // En Instagram no hay a quién avisarle por fuera: el aviso queda en el log del panel (ver conversation.js).
    notifyOwner: async (_owner, text) => { log("alert", text); },
  };

  // Perfil público para reconocer a alguien en la bandeja (mismo formato que usa WhatsApp, más usuario y seguidores).
  async function fetchProfile(igsid) {
    requireOpen();
    const p = await graph(igsid, { params: { fields: "name,username,profile_pic,follower_count,is_user_follow_business,is_business_follow_user,is_verified_user" } }).catch(() => ({}));
    if (p.username) usernames.set(igsid, p.username);
    return {
      photoUrl: p.profile_pic || null,
      about: null,
      aboutSetAt: null,
      business: null,
      instagram: {
        username: p.username || null,
        name: p.name || null,
        followers: p.follower_count ?? null,
        followsYou: p.is_user_follow_business ?? null,
        youFollow: p.is_business_follow_user ?? null,
        verified: p.is_verified_user ?? null,
      },
    };
  }

  return {
    start, stop, handleWebhook, messenger, fetchProfile,
    reconnect: start,
    isConnected: () => connection === "open",
    accountId: () => accountId,
  };
}
