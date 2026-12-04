// Ficha estructurada de personalidad ("Datos sobre vos"): convierte entre campos guiados y texto plano
// para el prompt, preservando cualquier texto libre previo sin pérdida.

export const PERSONA_FIELDS = [
  { key: "location", label: "Ciudad / barrio" },
  { key: "age", label: "Edad" },
  { key: "occupation", label: "Trabajo / estudio" },
  { key: "family", label: "Familia" },
  { key: "health", label: "Salud" },
  { key: "moves", label: "Mudanzas" },
  { key: "dates", label: "Fechas importantes" },
  { key: "plans", label: "Planes" },
  { key: "likes", label: "Gustos y hobbies" },
  { key: "dislikes", label: "Qué no me gusta" },
  { key: "routine", label: "Rutina diaria" },
  { key: "personality", label: "Personalidad" },
  { key: "boundaries", label: "Límites" },
];

const LABEL_TO_KEY = new Map([
  ...PERSONA_FIELDS.map((f) => [f.label.toLowerCase(), f.key]),
  ["ocupación / estudio", "occupation"],
  ["ocupacion / estudio", "occupation"],
  ["trabajo y estudio", "occupation"],
  ["estudio", "occupation"],
  ["trabajo", "occupation"],
  ["fechas", "dates"],
  ["personalidad y límites", "personality"],
  ["personalidad y limites", "personality"],
  ["limites", "boundaries"],
]);

export function emptyPersona() {
  const out = {};
  for (const f of PERSONA_FIELDS) out[f.key] = "";
  out.extra = "";
  return out;
}

/** Parsea texto plano de `about` en los campos de la ficha; las líneas sueltas van a `extra`. */
export function parsePersona(text = "") {
  const fields = emptyPersona();
  const extras = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^[-*•]?\s*([^:]+):\s*(.*)$/);
    const key = m && LABEL_TO_KEY.get(m[1].trim().toLowerCase());
    if (key) {
      const val = m[2].trim();
      fields[key] = fields[key] ? `${fields[key]}; ${val}` : val;
    } else {
      extras.push(raw.trimEnd());
    }
  }
  fields.extra = extras.join("\n").trim();
  return fields;
}

/** Formatea los campos completados en texto limpio para el system prompt. */
export function formatPersona(fields = {}) {
  const lines = [];
  for (const { key, label } of PERSONA_FIELDS) {
    const val = String(fields[key] ?? "").trim();
    if (val) lines.push(`- ${label}: ${val}`);
  }
  const extra = String(fields.extra ?? "").trim();
  if (extra) {
    if (lines.length) lines.push("");
    lines.push(extra);
  }
  return lines.join("\n");
}
