// Registro de las cuentas activas en este proceso: userId → tenant (src/tenant.js). Se crean a pedido (cuando
// el usuario abre el panel o le llega un webhook) y, al iniciar el servidor, se levantan las que tienen una
// sesión de WhatsApp o un token de Instagram guardados. Los datos no viven acá: vienen del store.
import { createTenant } from "./tenant.js";

/**
 * @param {{ client: object, cipher?: object, create?: typeof createTenant, tenantOptions?: object }} deps
 *   `tenantOptions` se pasa a cada createTenant (tests: { connect: false }).
 */
export function createTenantManager({ client, cipher, create = createTenant, tenantOptions = {} }) {
  const tenants = new Map(); // userId → Promise<tenant> (una sola creación aunque lleguen pedidos en paralelo)

  function get(userId) {
    if (!tenants.has(userId)) {
      const p = create({ ...tenantOptions, userId, client, cipher });
      p.catch(() => tenants.delete(userId)); // si el store no respondió, el próximo pedido reintenta
      tenants.set(userId, p);
    }
    return tenants.get(userId);
  }

  return {
    get,
    /** Ya está cargada (sin crearla). */
    peek: (userId) => tenants.get(userId) ?? null,
    async startAll() {
      const users = await client.listUsers();
      await Promise.all(users.map(async (u) => {
        try {
          const t = await get(u.id);
          if (t.isLinked()) await t.start({ onlyIfLinked: true });
        } catch (e) { console.error(`No pude cargar la cuenta ${u.username}: ${e.message}`); }
      }));
    },
    /** Detiene y olvida una cuenta (por ejemplo, al borrarla). */
    async stop(userId) {
      const p = tenants.get(userId);
      tenants.delete(userId);
      if (p) await (await p.catch(() => null))?.stop();
    },
    async stopAll() {
      const all = [...tenants.keys()];
      await Promise.all(all.map((id) => this.stop(id)));
    },
  };
}
