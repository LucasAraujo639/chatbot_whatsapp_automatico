import { Router } from "express";
import { AuthError, isAdmin } from "../auth.js";

// Cookies: `at` = access token JWT (todo el sitio), `rt` = refresh token (solo lo ven las rutas de /api/auth).
export const ACCESS_COOKIE = "at";
export const REFRESH_COOKIE = "rt";
const REFRESH_PATH = "/api/auth";
// Header que manda siempre el panel (web/src/api.js). Un sitio ajeno no puede agregarlo sin un preflight CORS,
// que este servidor no autoriza: así se bloquea el CSRF aunque el navegador mande la cookie.
export const CSRF_HEADER = "x-requested-with";
export const CSRF_VALUE = "contestador";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function readCookie(req, name) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

function setCookie(req, res, name, value, { path = "/", maxAgeMs }) {
  const attrs = [`${name}=${value}`, `Path=${path}`, "HttpOnly", "SameSite=Strict", `Max-Age=${Math.floor(maxAgeMs / 1000)}`];
  if (req.secure) attrs.push("Secure"); // detrás de HTTPS (con TRUST_PROXY si hay proxy delante)
  res.append("Set-Cookie", attrs.join("; "));
}

/**
 * @param {{ accounts: ReturnType<import("../auth.js").createAccounts>,
 *           tokens: ReturnType<import("../auth.js").createTokens>,
 *           ipThrottle: ReturnType<import("../auth.js").createThrottle>,
 *           userThrottle: ReturnType<import("../auth.js").createThrottle>,
 *           registerThrottle: ReturnType<import("../auth.js").createThrottle>,
 *           onDeleteUser?: (userId: string) => Promise<void> | void }} deps
 * ipThrottle cuenta los logins fallidos de una IP con cualquier usuario; userThrottle, los de una IP con un usuario;
 * registerThrottle, las cuentas creadas desde una IP.
 */
export function createAuth({ accounts, tokens, ipThrottle, userThrottle, registerThrottle, onDeleteUser = () => {} }) {
  const handle = (fn) => async (req, res) => {
    try { res.json(await fn(req, res)); } catch (e) {
      if (!(e instanceof AuthError)) console.error(e);
      res.status(e instanceof AuthError ? e.status : e.status === 503 ? 503 : 500)
        .json({ error: e instanceof AuthError ? e.message : e.status === 503 ? "El servicio de datos no responde" : "Error interno" });
    }
  };

  const setSession = (req, res, { accessToken, refreshToken }) => {
    setCookie(req, res, ACCESS_COOKIE, accessToken, { maxAgeMs: tokens.accessTtlSec * 1000 });
    setCookie(req, res, REFRESH_COOKIE, refreshToken, { path: REFRESH_PATH, maxAgeMs: tokens.refreshTtlMs });
  };
  const clearSession = (req, res) => {
    setCookie(req, res, ACCESS_COOKIE, "", { maxAgeMs: 0 });
    setCookie(req, res, REFRESH_COOKIE, "", { path: REFRESH_PATH, maxAgeMs: 0 });
  };
  const userAgent = (req) => String(req.get("user-agent") ?? "").slice(0, 300);

  /** Usuario del access token (o null). Solo verifica la firma: no consulta al store. */
  function currentUser(req) {
    const claims = tokens.verifyAccess(readCookie(req, ACCESS_COOKIE));
    return claims && { id: claims.sub, username: claims.username, role: claims.role, exp: claims.exp };
  }

  // Pedidos que modifican algo tienen que venir del panel (ver CSRF_HEADER).
  function csrf(req, res, next) {
    if (SAFE_METHODS.has(req.method) || req.get(CSRF_HEADER) === CSRF_VALUE) return next();
    res.status(403).json({ error: "Pedido rechazado (falta el header del panel)" });
  }

  function authenticate(req, res, next) {
    const user = currentUser(req);
    if (!user) return res.status(401).json({ error: "Tenés que iniciar sesión" });
    req.user = user;
    next();
  }

  function requireAdmin(req, res, next) {
    if (isAdmin(req.user)) return next();
    res.status(403).json({ error: "Tu usuario no tiene permiso para esto" });
  }

  const authRouter = Router();
  authRouter.post("/register", handle(async (req, res) => {
    const wait = registerThrottle.retryAfter(req.ip);
    if (wait > 0) {
      res.set("Retry-After", String(wait));
      throw new AuthError(`Demasiadas cuentas creadas desde esta conexión. Probá de nuevo en ${Math.ceil(wait / 60)} minutos`, 429);
    }
    const { username, email, password } = req.body ?? {};
    const user = await accounts.register({ username, email, password });
    registerThrottle.fail(req.ip); // cuenta cada alta, no solo los errores
    setSession(req, res, await tokens.issue(user, userAgent(req)));
    return user;
  }));
  authRouter.post("/login", handle(async (req, res) => {
    const login = String(req.body?.username ?? req.body?.login ?? "").trim().toLowerCase();
    const password = String(req.body?.password ?? "");
    const ipKey = req.ip, userKey = `${req.ip}|${login}`;
    const wait = Math.max(ipThrottle.retryAfter(ipKey), userThrottle.retryAfter(userKey));
    if (wait > 0) {
      res.set("Retry-After", String(wait));
      throw new AuthError(`Demasiados intentos. Probá de nuevo en ${Math.ceil(wait / 60)} minutos`, 429);
    }
    const user = login && password ? await accounts.authenticate(login, password) : null;
    if (!user) {
      ipThrottle.fail(ipKey);
      userThrottle.fail(userKey);
      throw new AuthError("Usuario o contraseña incorrectos", 401);
    }
    userThrottle.reset(userKey);
    await tokens.revoke(readCookie(req, REFRESH_COOKIE)); // no reutilizar una sesión previa (fijación de sesión)
    setSession(req, res, await tokens.issue(user, userAgent(req)));
    return user;
  }));
  authRouter.post("/refresh", handle(async (req, res) => {
    const out = await tokens.refresh(readCookie(req, REFRESH_COOKIE), userAgent(req));
    if (!out) { clearSession(req, res); throw new AuthError("Tenés que iniciar sesión", 401); }
    setSession(req, res, out);
    return out.user;
  }));
  authRouter.post("/logout", handle(async (req, res) => {
    await tokens.revoke(readCookie(req, REFRESH_COOKIE));
    tokens.revokeAccess(readCookie(req, ACCESS_COOKIE));
    clearSession(req, res);
    return { ok: true };
  }));
  authRouter.get("/me", authenticate, handle(async (req) => {
    const user = await accounts.get(req.user.id);
    if (!user) throw new AuthError("Tenés que iniciar sesión", 401);
    return user;
  }));
  // Cambiar la propia contraseña: pide la actual, cierra todas las sesiones y abre una nueva en este navegador.
  authRouter.put("/password", authenticate, handle(async (req, res) => {
    const { current, next } = req.body ?? {};
    if (!(await accounts.authenticate(req.user.username, String(current ?? "")))) throw new AuthError("La contraseña actual no es correcta", 400);
    const user = await accounts.setPassword(req.user.id, next);
    await tokens.revokeUser(user.id);
    setSession(req, res, await tokens.issue(user, userAgent(req)));
    return { ok: true };
  }));

  // Administración de cuentas de la plataforma (solo admin).
  const usersRouter = Router();
  usersRouter.use(requireAdmin);
  usersRouter.get("/", handle(async () => ({ users: await accounts.list() })));
  usersRouter.patch("/:id", handle(async (req) => {
    const { role, password } = req.body ?? {};
    if (req.params.id === req.user.id && role !== undefined && role !== req.user.role) throw new AuthError("No podés cambiar tu propio rol");
    let user = await accounts.get(req.params.id);
    if (!user) throw new AuthError("No existe ese usuario", 404);
    if (role !== undefined) user = await accounts.setRole(user.id, role);
    if (password !== undefined) { user = await accounts.setPassword(user.id, password); await tokens.revokeUser(user.id); }
    return user;
  }));
  usersRouter.delete("/:id", handle(async (req) => {
    if (req.params.id === req.user.id) throw new AuthError("No podés borrar tu propio usuario");
    await onDeleteUser(req.params.id); // primero se detiene su bot (y se guarda lo pendiente)
    const user = await accounts.remove(req.params.id);
    await tokens.revokeUser(user.id).catch(() => {});
    return { ok: true };
  }));

  return { csrf, authenticate, requireAdmin, currentUser, authRouter, usersRouter };
}
