// Repositorio en PostgreSQL. No guarda nada en memoria entre pedidos: el servicio es stateless.
import fs from "node:fs";
import { conflict } from "./errors.js";

const MIGRATIONS = new URL("../migrations/", import.meta.url);

const toUser = (r) => r && { id: r.id, username: r.username, email: r.email, passwordHash: r.password_hash, role: r.role, createdAt: r.created_at.toISOString() };
const USER_COLS = "id, username, email, password_hash, role, created_at";

function uniqueViolation(e) {
  if (e.code !== "23505") return e;
  return conflict(String(e.constraint).includes("email") ? "Ya existe una cuenta con ese email" : "Ya existe un usuario con ese nombre");
}

export async function migrate(pool) {
  for (const f of fs.readdirSync(MIGRATIONS).filter((n) => n.endsWith(".sql")).sort()) {
    await pool.query(fs.readFileSync(new URL(f, MIGRATIONS), "utf8"));
  }
}

/** @param {import("pg").Pool} pool */
export function createPostgresRepo(pool) {
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0] ?? null;
  async function tx(fn) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const out = await fn(client);
      await client.query("COMMIT");
      return out;
    } catch (e) { await client.query("ROLLBACK"); throw e; } finally { client.release(); }
  }

  return {
    async createUser({ username, email, passwordHash, role }) {
      try {
        // Sin rol explícito, la primera cuenta es admin de la plataforma.
        return toUser(await one(
          `INSERT INTO users (username, email, password_hash, role)
           VALUES ($1, $2, $3, COALESCE($4, CASE WHEN EXISTS (SELECT 1 FROM users) THEN 'user' ELSE 'admin' END))
           RETURNING ${USER_COLS}`, [username, email, passwordHash, role ?? null]));
      } catch (e) { throw uniqueViolation(e); }
    },
    async getUser(id) { return toUser(await one(`SELECT ${USER_COLS} FROM users WHERE id = $1`, [id])); },
    async findUserByLogin(login) { return toUser(await one(`SELECT ${USER_COLS} FROM users WHERE username = $1 OR email = $1 LIMIT 1`, [login])); },
    async listUsers() { return (await pool.query(`SELECT ${USER_COLS} FROM users ORDER BY created_at`)).rows.map(toUser); },
    async updateUser(id, { email, passwordHash, role }) {
      try {
        return toUser(await one(
          `UPDATE users SET email = COALESCE($2, email), password_hash = COALESCE($3, password_hash), role = COALESCE($4, role)
           WHERE id = $1 RETURNING ${USER_COLS}`, [id, email ?? null, passwordHash ?? null, role ?? null]));
      } catch (e) { throw uniqueViolation(e); }
    },
    async deleteUser(id) { return (await pool.query("DELETE FROM users WHERE id = $1", [id])).rowCount > 0; },

    async createRefreshToken({ tokenHash, userId, expiresAt, userAgent = "" }) {
      await pool.query("DELETE FROM refresh_tokens WHERE expires_at <= now()");
      try {
        await pool.query("INSERT INTO refresh_tokens (token_hash, user_id, expires_at, user_agent) VALUES ($1, $2, $3, $4)", [tokenHash, userId, expiresAt, userAgent]);
        return true;
      } catch (e) { if (e.code === "23503") return false; throw e; }
    },
    rotateRefreshToken: (oldHash, { tokenHash, expiresAt, userAgent = "" }) => tx(async (c) => {
      const old = (await c.query("SELECT user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE", [oldHash])).rows[0];
      if (!old || old.expires_at <= new Date()) return { status: "invalid" };
      if (old.revoked_at) return { status: "reused", userId: old.user_id };
      await c.query("UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1", [oldHash]);
      await c.query("INSERT INTO refresh_tokens (token_hash, user_id, expires_at, user_agent) VALUES ($1, $2, $3, $4)", [tokenHash, old.user_id, expiresAt, userAgent]);
      return { status: "ok", userId: old.user_id };
    }),
    async deleteRefreshToken(hash) { await pool.query("DELETE FROM refresh_tokens WHERE token_hash = $1", [hash]); },
    async deleteUserRefreshTokens(userId) { await pool.query("DELETE FROM refresh_tokens WHERE user_id = $1", [userId]); },

    async listDocuments(userId, namespace) {
      const { rows } = await pool.query(
        "SELECT namespace, key, value, updated_at FROM documents WHERE user_id = $1 AND ($2::text IS NULL OR namespace = $2)",
        [userId, namespace ?? null]);
      return rows.map((r) => ({ namespace: r.namespace, key: r.key, value: r.value, updatedAt: r.updated_at.toISOString() }));
    },
    async putDocument(userId, namespace, key, value) {
      try {
        await pool.query(
          `INSERT INTO documents (user_id, namespace, key, value) VALUES ($1, $2, $3, $4)
           ON CONFLICT (user_id, namespace, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
          [userId, namespace, key, JSON.stringify(value)]);
        return true;
      } catch (e) { if (e.code === "23503") return false; throw e; }
    },
    async putDocuments(userId, list) {
      if (!list.length) return !!(await one("SELECT 1 FROM users WHERE id = $1", [userId]));
      try {
        await pool.query(
          `INSERT INTO documents (user_id, namespace, key, value)
           SELECT $1, d.namespace, d.key, d.value FROM jsonb_to_recordset($2::jsonb) AS d(namespace text, key text, value jsonb)
           ON CONFLICT (user_id, namespace, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
          [userId, JSON.stringify(list)]);
        return true;
      } catch (e) { if (e.code === "23503") return false; throw e; }
    },
    async deleteDocument(userId, namespace, key) { await pool.query("DELETE FROM documents WHERE user_id = $1 AND namespace = $2 AND key = $3", [userId, namespace, key]); },
    async deleteNamespace(userId, namespace) { await pool.query("DELETE FROM documents WHERE user_id = $1 AND namespace = $2", [userId, namespace]); },
  };
}
