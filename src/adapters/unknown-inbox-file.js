// Adaptador de la bandeja de desconocidos: la persiste en un JSON (data/unknown-inbox.json).
import fs from "node:fs";
import path from "node:path";
import { createUnknownInbox } from "../unknown-inbox.js";

export function createUnknownInboxFile(file, { now } = {}) {
  return createUnknownInbox({
    load: () => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return {}; } },
    save: (data) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(data, null, 2));
    },
    ...(now && { now }),
  });
}
