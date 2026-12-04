-- Esquema del servicio de persistencia. Idempotente: se corre en cada arranque.
CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username      text NOT NULL UNIQUE,
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Solo el hash del refresh token. revoked_at se marca al rotarlo: si alguien vuelve a usar uno ya rotado,
-- es señal de robo y el bot cierra todas las sesiones del usuario.
CREATE TABLE IF NOT EXISTS refresh_tokens (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_agent text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS refresh_tokens_user ON refresh_tokens(user_id);

-- Todo lo demás del usuario (config, historial, estilo, bandeja, sesión de WhatsApp…) como documentos JSON.
CREATE TABLE IF NOT EXISTS documents (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  namespace  text NOT NULL,
  key        text NOT NULL,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, namespace, key)
);
