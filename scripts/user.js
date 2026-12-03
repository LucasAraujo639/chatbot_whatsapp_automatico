// Crea un usuario del panel, o le cambia la contraseña (y el rol) si ya existe. Sirve para crear el primer
// admin y para recuperar el acceso. Cierra las sesiones abiertas de ese usuario.
//   npm run user -- <usuario> [admin|operador|lector]
// La contraseña se pide por teclado (no queda en el historial). Sin terminal, se lee de PANEL_PASSWORD.
import readline from "node:readline";
import { ROLES, AuthError, createUserStore, createSessionStore } from "../src/auth.js";

const [username, role] = process.argv.slice(2);
if (!username || (role && !ROLES.includes(role))) {
  console.error(`Uso: npm run user -- <usuario> [${ROLES.join("|")}]`);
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
  const users = createUserStore();
  const password = await readPassword();
  const existing = users.get(username);
  if (existing) {
    const user = await users.update(username, { password, ...(role && { role }) });
    createSessionStore().revokeUser(user.username);
    console.log(`Listo: actualicé "${user.username}" (rol ${user.role}) y cerré sus sesiones.`);
  } else {
    const user = await users.create({ username, password, role: role ?? (users.count() ? "lector" : "admin") });
    console.log(`Listo: creé "${user.username}" con rol ${user.role}.`);
  }
} catch (e) {
  console.error(e instanceof AuthError ? e.message : e);
  process.exit(1);
}
