// Repositorio en memoria: misma interfaz que repo-postgres.js. Para tests (y para probar sin base de datos).
import crypto from "node:crypto";
import { conflict } from "./errors.js";

const clone = (v) => (v === undefined ? v : structuredClone(v));

export function createMemoryRepo({ now = () => new Date() } = {}) {
  const users = new Map();
  const tokens = new Map();
  const docs = new Map(); // `${userId}\0${ns}\0${key}` → { userId, namespace, key, value, updatedAt }
  const docKey = (u, ns, k) => `${u}\0${ns}\0${k}`;

  const publicUser = (u) => u && { ...u };
  const isTaken = (field, value, exceptId) => [...users.values()].some((u) => u[field] === value && u.id !== exceptId);

  return {
    async createUser({ username, email, passwordHash, role }) {
      if (isTaken("username", username)) throw conflict("Ya existe un usuario con ese nombre");
      if (isTaken("email", email)) throw conflict("Ya existe una cuenta con ese email");
      const user = { id: crypto.randomUUID(), username, email, passwordHash, role: role ?? (users.size ? "user" : "admin"), createdAt: now().toISOString() };
      users.set(user.id, user);
      return publicUser(user);
    },
    async getUser(id) { return publicUser(users.get(id)) ?? null; },
    async findUserByLogin(login) { return publicUser([...users.values()].find((u) => u.username === login || u.email === login)) ?? null; },
    async listUsers() { return [...users.values()].map(publicUser); },
    async updateUser(id, patch) {
      const user = users.get(id);
      if (!user) return null;
      if (patch.email !== undefined && isTaken("email", patch.email, id)) throw conflict("Ya existe una cuenta con ese email");
      Object.assign(user, Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
      return publicUser(user);
    },
    async deleteUser(id) {
      if (!users.delete(id)) return false;
      for (const [h, t] of tokens) if (t.userId === id) tokens.delete(h);
      for (const [k, d] of docs) if (d.userId === id) docs.delete(k);
      return true;
    },

    async createRefreshToken({ tokenHash, userId, expiresAt, userAgent = "" }) {
      if (!users.has(userId)) return false;
      for (const [h, t] of tokens) if (new Date(t.expiresAt) <= now()) tokens.delete(h);
      tokens.set(tokenHash, { tokenHash, userId, expiresAt, userAgent, revokedAt: null });
      return true;
    },
    async rotateRefreshToken(oldHash, { tokenHash, expiresAt, userAgent = "" }) {
      const old = tokens.get(oldHash);
      if (!old || new Date(old.expiresAt) <= now()) return { status: "invalid" };
      if (old.revokedAt) return { status: "reused", userId: old.userId };
      old.revokedAt = now().toISOString();
      tokens.set(tokenHash, { tokenHash, userId: old.userId, expiresAt, userAgent, revokedAt: null });
      return { status: "ok", userId: old.userId };
    },
    async deleteRefreshToken(hash) { tokens.delete(hash); },
    async deleteUserRefreshTokens(userId) { for (const [h, t] of tokens) if (t.userId === userId) tokens.delete(h); },

    async listDocuments(userId, namespace) {
      return [...docs.values()]
        .filter((d) => d.userId === userId && (namespace === undefined || d.namespace === namespace))
        .map(({ namespace: ns, key, value, updatedAt }) => ({ namespace: ns, key, value: clone(value), updatedAt }));
    },
    async putDocument(userId, namespace, key, value) {
      if (!users.has(userId)) return false;
      docs.set(docKey(userId, namespace, key), { userId, namespace, key, value: clone(value), updatedAt: now().toISOString() });
      return true;
    },
    async putDocuments(userId, list) {
      if (!users.has(userId)) return false;
      for (const d of list) docs.set(docKey(userId, d.namespace, d.key), { userId, namespace: d.namespace, key: d.key, value: clone(d.value), updatedAt: now().toISOString() });
      return true;
    },
    async deleteDocument(userId, namespace, key) { docs.delete(docKey(userId, namespace, key)); },
    async deleteNamespace(userId, namespace) {
      for (const [k, d] of docs) if (d.userId === userId && d.namespace === namespace) docs.delete(k);
    },
  };
}
