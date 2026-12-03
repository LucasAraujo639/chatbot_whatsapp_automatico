import { Router } from "express";
import { AuthError, can, requiredPermission, isSafeMethod } from "../auth.js";

export const SESSION_COOKIE = "sid";
// Header que manda siempre el panel (web/src/api.js). Un sitio ajeno no puede agregarlo sin un preflight CORS,
// que este servidor no autoriza: así se bloquea el CSRF aunque el navegador mande la cookie.
export const CSRF_HEADER = "x-requested-with";
export const CSRF_VALUE = "contestador";

function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

function setSessionCookie(req, res, token, maxAgeMs) {
  const attrs = [`${SESSION_COOKIE}=${token}`, "Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (req.secure) attrs.push("Secure"); // detrás de HTTPS (con TRUST_PROXY si hay proxy delante)
  res.append("Set-Cookie", attrs.join("; "));
}
const clearSessionCookie = (req, res) => setSessionCookie(req, res, "", 0);

/**
 * @param {{ users: ReturnType<import("../auth.js").createUserStore>,
 *           sessions: ReturnType<import("../auth.js").createSessionStore>,
 *           ipThrottle: ReturnType<import("../auth.js").createThrottle>,
 *           userThrottle: ReturnType<import("../auth.js").createThrottle> }} deps
 * ipThrottle cuenta los fallos de una IP con cualquier usuario; userThrottle, los de una IP con un usuario.
 */
export function createAuth({ users, sessions, ipThrottle, userThrottle }) {
  const handle = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (e) {
      if (!(e instanceof AuthError)) console.error(e);
      res.status(e instanceof AuthError ? e.status : 500).json({ error: e instanceof AuthError ? e.message : "Error interno" });
    }
  };

  /** Usuario de la sesión del pedido (o null). Se lee siempre del store: un cambio de rol o un borrado aplica ya. */
  function currentUser(req) {
    const token = readCookie(req, SESSION_COOKIE);
    const session = sessions.get(token);
    const user = session && users.get(session.username);
    return user ? { ...user, token } : null;
  }

  // Pedidos que modifican algo tienen que venir del panel (ver CSRF_HEADER).
  function csrf(req, res, next) {
    if (isSafeMethod(req.method) || req.get(CSRF_HEADER) === CSRF_VALUE) return next();
    res.status(403).json({ error: "Pedido rechazado (falta el header del panel)" });
  }

  function authenticate(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: "Tenés que iniciar sesión" });
    req.user = user;
    next();
  }

  // Se monta en /api: req.path es relativo a /api.
  function authorize(req, res, next) {
    const permission = requiredPermission(req.method, req.path, req.body);
    if (can(req.user?.role, permission)) return next();
    res.status(403).json({ error: "Tu usuario no tiene permiso para esto" });
  }

  const authRouter = Router();
  authRouter.post("/login", handle(async (req, res) => {
    const username = String(req.body?.username ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");
    const ipKey = req.ip, userKey = `${req.ip}|${username}`;
    const wait = Math.max(ipThrottle.retryAfter(ipKey), userThrottle.retryAfter(userKey));
    if (wait > 0) {
      res.set("Retry-After", String(wait));
      throw new AuthError(`Demasiados intentos. Probá de nuevo en ${Math.ceil(wait / 60)} minutos`, 429);
    }
    const user = username && password ? await users.authenticate(username, password) : null;
    if (!user) {
      ipThrottle.fail(ipKey);
      userThrottle.fail(userKey);
      throw new AuthError("Usuario o contraseña incorrectos", 401);
    }
    userThrottle.reset(userKey);
    sessions.revoke(readCookie(req, SESSION_COOKIE)); // no reutilizar una sesión previa (fijación de sesión)
    setSessionCookie(req, res, sessions.create(user.username), sessions.ttlMs);
    return user;
  }));
  authRouter.post("/logout", handle((req, res) => {
    sessions.revoke(readCookie(req, SESSION_COOKIE));
    clearSessionCookie(req, res);
    return { ok: true };
  }));
  authRouter.get("/me", authenticate, handle((req) => users.get(req.user.username)));
  // Cambiar la propia contraseña: pide la actual y cierra las demás sesiones.
  authRouter.put("/password", authenticate, handle(async (req) => {
    const { current, next } = req.body ?? {};
    if (!(await users.authenticate(req.user.username, String(current ?? "")))) throw new AuthError("La contraseña actual no es correcta", 400);
    await users.update(req.user.username, { password: next });
    sessions.revokeUser(req.user.username, req.user.token);
    return { ok: true };
  }));

  // Administración de usuarios (solo admin: lo exige `authorize` por estar bajo /api/users).
  const usersRouter = Router();
  usersRouter.get("/", handle(() => ({ users: users.list() })));
  usersRouter.post("/", handle((req) => users.create(req.body ?? {})));
  usersRouter.patch("/:username", handle(async (req) => {
    const { role, password } = req.body ?? {};
    const user = await users.update(req.params.username, { role, password });
    if (password !== undefined) sessions.revokeUser(user.username, user.username === req.user.username ? req.user.token : undefined);
    return user;
  }));
  usersRouter.delete("/:username", handle((req) => {
    const name = String(req.params.username).toLowerCase();
    if (name === req.user.username) throw new AuthError("No podés borrar tu propio usuario");
    users.remove(name);
    sessions.revokeUser(name);
    return { ok: true };
  }));

  return { csrf, authenticate, authorize, currentUser, authRouter, usersRouter };
}
