// Cliente HTTP del servicio de persistencia (services/store). Es el único lugar del bot que sabe que los datos
// viven en otro servidor: expone la misma interfaz que el repositorio del store (createMemoryRepo), así los tests
// pueden usar el repo en memoria directamente en lugar de este cliente.

export class StoreError extends Error {
  constructor(message, status = 500) { super(message); this.status = status; }
}

/**
 * @param {{ url: string, token: string, fetch?: typeof fetch, timeoutMs?: number }} opts
 */
export function createStoreClient({ url, token, fetch: doFetch = globalThis.fetch, timeoutMs = 15_000 }) {
  if (!url) throw new Error("Falta STORE_URL (la dirección del servicio de persistencia)");
  if (!token) throw new Error("Falta STORE_API_TOKEN");
  const base = url.replace(/\/+$/, "");
  const enc = encodeURIComponent;

  async function call(method, path, body, { allow404 = false } = {}) {
    let res;
    try {
      res = await doFetch(base + path, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body !== undefined && { "content-type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new StoreError(`No hay conexión con el servicio de persistencia (${e.message})`, 503);
    }
    if (res.status === 204) return undefined;
    const json = await res.json().catch(() => ({}));
    if (res.status === 404 && allow404) return null;
    if (!res.ok) throw new StoreError(json.error || `Store: HTTP ${res.status}`, res.status);
    return json;
  }
  const ok404 = { allow404: true };

  return {
    createUser: (u) => call("POST", "/users", u),
    getUser: (id) => call("GET", `/users/${enc(id)}`, undefined, ok404),
    findUserByLogin: (login) => call("GET", `/users/by-login/${enc(login)}`, undefined, ok404),
    listUsers: async () => (await call("GET", "/users")).users,
    updateUser: (id, patch) => call("PATCH", `/users/${enc(id)}`, patch, ok404),
    deleteUser: async (id) => (await call("DELETE", `/users/${enc(id)}`, undefined, ok404)) !== null,

    createRefreshToken: async (t) => (await call("POST", "/refresh-tokens", t, ok404)) !== null,
    rotateRefreshToken: (oldHash, t) => call("POST", "/refresh-tokens/rotate", { oldHash, ...t }),
    deleteRefreshToken: (hash) => call("DELETE", `/refresh-tokens/${enc(hash)}`),
    deleteUserRefreshTokens: (userId) => call("DELETE", `/users/${enc(userId)}/refresh-tokens`),

    listDocuments: async (userId, namespace) =>
      (await call("GET", `/users/${enc(userId)}/documents${namespace ? `?namespace=${enc(namespace)}` : ""}`)).documents,
    putDocument: async (userId, ns, key, value) => (await call("PUT", `/users/${enc(userId)}/documents/${enc(ns)}/${enc(key)}`, { value }, ok404)) !== null,
    putDocuments: async (userId, documents) => (await call("PUT", `/users/${enc(userId)}/documents`, { documents }, ok404)) !== null,
    deleteDocument: (userId, ns, key) => call("DELETE", `/users/${enc(userId)}/documents/${enc(ns)}/${enc(key)}`),
    deleteNamespace: (userId, ns) => call("DELETE", `/users/${enc(userId)}/documents/${enc(ns)}`),
  };
}
