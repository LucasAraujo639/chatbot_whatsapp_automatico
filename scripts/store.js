// Lo que comparten los scripts: el cliente del servicio de persistencia y la búsqueda de una cuenta.
import "dotenv/config";
import { createStoreClient } from "../src/adapters/store-client.js";

export function storeFromEnv() {
  try { return createStoreClient({ url: process.env.STORE_URL, token: process.env.STORE_API_TOKEN }); }
  catch (e) { console.error(`${e.message}. Mirá .env.example.`); process.exit(1); }
}

export async function findUserOrExit(client, login) {
  const user = await client.findUserByLogin(String(login).trim().toLowerCase());
  if (!user) { console.error(`No existe la cuenta "${login}".`); process.exit(1); }
  return user;
}
