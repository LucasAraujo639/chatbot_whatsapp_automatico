// Header que el servidor exige en todo pedido que modifica algo (protección CSRF, ver src/routes/auth.js).
const CSRF = { 'X-Requested-With': 'contestador' }

// Si la sesión venció o la cerraron, se avisa a App para que muestre el login.
export const SESSION_EXPIRED = 'session-expired'

// Rutas que no se reintentan con refresh: son las que abren o cierran la sesión.
const NO_REFRESH = ['/auth/login', '/auth/register', '/auth/refresh', '/auth/logout']

// El access token dura 15 minutos; cuando vence, se renueva con el refresh token (cookie HttpOnly) una sola vez
// aunque fallen varios pedidos a la vez.
let refreshing = null
export function refreshSession() {
  refreshing ??= fetch('/api/auth/refresh', { method: 'POST', headers: CSRF })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => { refreshing = null })
  return refreshing
}

async function send(path, method, body) {
  try {
    return await fetch('/api' + path, {
      method,
      headers: { ...CSRF, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    // El navegador solo dice "Failed to fetch": el panel no llega al servidor del bot
    throw new Error('No hay conexión con el servidor del bot (¿está corriendo o se está reiniciando? Probá de nuevo en unos segundos)')
  }
}

export async function api(path, method = 'GET', body) {
  let res = await send(path, method, body)
  if (res.status === 401 && !NO_REFRESH.includes(path)) {
    if (await refreshSession()) res = await send(path, method, body)
    if (res.status === 401) window.dispatchEvent(new Event(SESSION_EXPIRED))
  }
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error || (res.status >= 500 && !json.error ? 'El servidor del bot no responde (¿está corriendo?)' : res.statusText))
  return json
}
