// Adaptador del asistente de bienvenida: guarda sus instrucciones y reglas en un JSON (data/greeter.json).
import fs from "node:fs";
import path from "node:path";
import { sanitizeGreeter } from "../greeter.js";

export const GREETER_FILE = "data/greeter.json";

export function createGreeterStore(file = GREETER_FILE) {
  return {
    load() { try { return sanitizeGreeter(JSON.parse(fs.readFileSync(file, "utf8"))); } catch { return sanitizeGreeter(); } },
    save(raw) {
      const data = sanitizeGreeter(raw);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data, null, 2));
      return data;
    },
  };
}
