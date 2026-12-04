// Caché write-through de los documentos de un usuario. Al arrancar se traen todos del servicio de persistencia
// (`hydrate`); después las lecturas son síncronas desde memoria (el núcleo del bot no cambia) y las escrituras
// se mandan en segundo plano: agrupadas por clave (`debounceMs`) y en orden. `flush()` espera a que se guarde todo.
// No es estado propio del bot: es una copia de lo que hay en el store, que es la fuente de verdad.

/**
 * @typedef {object} DocStore
 * @property {(ns: string, key: string, fallback?: any) => any} read
 * @property {(ns: string, key: string, value: any) => any} write
 * @property {(ns: string, key: string) => void} remove
 * @property {(ns: string) => void} removeNamespace
 * @property {(ns: string) => string[]} keys
 * @property {() => Promise<void>} flush
 */

const pendingKey = (ns, key) => `${ns}\0${key}`;

/**
 * @param {{ client: { listDocuments: Function, putDocument: Function, deleteDocument: Function, deleteNamespace: Function },
 *           userId: string, debounceMs?: number, retryMs?: number, onError?: (e: Error) => void,
 *           setTimeout?: typeof setTimeout, clearTimeout?: typeof clearTimeout }} opts
 * @returns {DocStore & { hydrate: () => Promise<DocStore> }}
 */
export function createDocStore({
  client, userId, debounceMs = 400, retryMs = 5000, onError = (e) => console.error(`[store] ${e.message}`),
  setTimeout: setT = setTimeout, clearTimeout: clearT = clearTimeout,
}) {
  const cache = new Map(); // ns → Map<key, value>
  const timers = new Map(); // pendingKey → { timer, ns, key }
  let chain = Promise.resolve(); // las escrituras salen de a una y en orden

  const nsMap = (ns) => { if (!cache.has(ns)) cache.set(ns, new Map()); return cache.get(ns); };
  const enqueue = (op) => { const run = chain.then(op); chain = run.catch(() => {}); return run; };

  function persist(ns, key) {
    timers.delete(pendingKey(ns, key));
    return enqueue(async () => {
      const map = cache.get(ns);
      // Se manda el valor del momento (no el del write): varias escrituras seguidas son un solo PUT.
      if (map?.has(key)) await client.putDocument(userId, ns, key, map.get(key));
      else await client.deleteDocument(userId, ns, key);
    }).catch((e) => { onError(e); schedule(ns, key, retryMs); });
  }
  function schedule(ns, key, delay = debounceMs) {
    const id = pendingKey(ns, key);
    if (timers.has(id)) clearT(timers.get(id).timer);
    const timer = setT(() => persist(ns, key), delay);
    timer.unref?.();
    timers.set(id, { timer, ns, key });
  }
  const cancel = (ns, key) => { const id = pendingKey(ns, key); if (timers.has(id)) { clearT(timers.get(id).timer); timers.delete(id); } };

  return {
    async hydrate() {
      cache.clear();
      for (const d of await client.listDocuments(userId)) nsMap(d.namespace).set(d.key, d.value);
      return this;
    },
    read(ns, key, fallback) {
      const map = cache.get(ns);
      return map?.has(key) ? map.get(key) : fallback;
    },
    write(ns, key, value) {
      nsMap(ns).set(key, value);
      schedule(ns, key);
      return value;
    },
    remove(ns, key) {
      if (!cache.get(ns)?.has(key)) return;
      cache.get(ns).delete(key);
      schedule(ns, key);
    },
    removeNamespace(ns) {
      for (const key of cache.get(ns)?.keys() ?? []) cancel(ns, key);
      cache.delete(ns);
      enqueue(() => client.deleteNamespace(userId, ns)).catch(onError);
    },
    keys: (ns) => [...(cache.get(ns)?.keys() ?? [])],
    async flush() {
      await Promise.all([...timers.values()].map(({ ns, key }) => { cancel(ns, key); return persist(ns, key); }));
      await chain;
    },
  };
}

/** Doc-store solo en memoria (tests y simulaciones): misma interfaz, sin servicio detrás. */
export function createMemoryDocStore(initial = {}) {
  const cache = new Map(Object.entries(initial).map(([ns, docs]) => [ns, new Map(Object.entries(docs))]));
  const nsMap = (ns) => { if (!cache.has(ns)) cache.set(ns, new Map()); return cache.get(ns); };
  return {
    async hydrate() { return this; },
    read: (ns, key, fallback) => (cache.get(ns)?.has(key) ? cache.get(ns).get(key) : fallback),
    write: (ns, key, value) => { nsMap(ns).set(key, value); return value; },
    remove: (ns, key) => { cache.get(ns)?.delete(key); },
    removeNamespace: (ns) => { cache.delete(ns); },
    keys: (ns) => [...(cache.get(ns)?.keys() ?? [])],
    flush: async () => {},
    /** Solo tests: todo lo guardado, como objeto. */
    dump: () => Object.fromEntries([...cache].map(([ns, m]) => [ns, Object.fromEntries(m)])),
  };
}
