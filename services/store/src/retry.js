const TRANSIENT_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENOTFOUND",
  "EPIPE",
  "08001", // sqlclient_unable_to_establish_sqlconnection
  "08006", // connection_failure
  "57P03", // cannot_connect_now (Postgres iniciando)
]);

/** Indica si el error de PostgreSQL/red es transitorio y conviene reintentarlo. */
export function isTransientDbError(err) {
  if (!err) return false;
  if (TRANSIENT_CODES.has(err.code)) return true;
  if (Array.isArray(err.errors)) return err.errors.some(isTransientDbError);
  return false;
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("Aborted"));
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Ejecuta `fn` con reintentos acotados y exponential backoff + jitter
 * únicamente ante errores transitorios de conexión.
 */
export async function retryTransient(fn, {
  maxAttempts = 8,
  baseDelayMs = 1000,
  maxDelayMs = 15_000,
  jitterMs = 500,
  onRetry,
  signal,
  sleep = wait,
  random = Math.random,
} = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= maxAttempts || !isTransientDbError(err)) throw err;
      const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const delayMs = expDelay + Math.floor(random() * jitterMs);
      onRetry?.({ attempt, maxAttempts, delayMs, err });
      await sleep(delayMs, signal);
    }
  }
}
