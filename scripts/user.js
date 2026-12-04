// Crea una cuenta del panel, o le cambia la contraseña (y el rol) si ya existe. Sirve para crear cuentas sin
// pasar por el registro y para recuperar el acceso. Cierra las sesiones abiertas de esa cuenta.
//   npm run user -- <usuario> [admin|user] [--email <email>]
// El email solo hace falta al crear. La contraseña se pide por teclado (no queda en el historial); sin
// terminal, se lee de PANEL_PASSWORD. Necesita el servicio de persistencia andando (STORE_URL).
import readline from "node:readline";
import { ROLES, AuthError, createAccounts } from "../src/auth.js";
import { storeFromEnv } from "./store.js";

const args = process.argv.slice(2);
const emailAt = args.indexOf("--email");
const email = emailAt >= 0 ? args.splice(emailAt, 2)[1] : undefined;
const [username, role] = args;
if (!username || (role && !ROLES.includes(role))) {
  console.error(`Uso: npm run user -- <usuario> [${ROLES.join("|")}] [--email <email>]`);
  process.exit(1);
}

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(question); };
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
  });
}

async function readPassword() {
  if (!process.stdin.isTTY) return process.env.PANEL_PASSWORD ?? "";
  const first = await askHidden("Contraseña: ");
  const again = await askHidden("Repetila: ");
  if (first !== again) throw new AuthError("Las contraseñas no coinciden");
  return first;
}

try {
  const client = storeFromEnv();
  const accounts = createAccounts(client);
  const existing = await accounts.findByLogin(username);
  if (!existing && !email) throw new AuthError("Para crear la cuenta pasá también --email <email>");
  const password = await readPassword();
  if (existing) {
    let user = await accounts.setPassword(existing.id, password);
    if (role) user = await accounts.setRole(existing.id, role);
    await client.deleteUserRefreshTokens(user.id); // el bot rechaza sus access tokens en ≤15 min (vencen solos)
    console.log(`Listo: actualicé "${user.username}" (rol ${user.role}) y cerré sus sesiones.`);
  } else {
    const user = await accounts.register({ username, email, password, role });
    console.log(`Listo: creé "${user.username}" con rol ${user.role}.`);
  }
} catch (e) {
  console.error(e instanceof AuthError ? e.message : e.message ?? e);
  process.exit(1);
}
