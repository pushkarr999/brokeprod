-- Email signups (spec section 11). Collect only; sending starts at about 1,000 signups.
CREATE TABLE IF NOT EXISTS signups (
  email      TEXT PRIMARY KEY,          -- lower-cased
  created_at TEXT NOT NULL,             -- ISO timestamp
  source     TEXT NOT NULL DEFAULT ''   -- page the form was on, e.g. "/" or "/incidents/x/"
);

-- Accounts and synced progress (Phase 5). The Pages Functions also create these on first use
-- (src/lib/accounts.ts SCHEMA), so running this file by hand is optional.
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  github_id     INTEGER NOT NULL UNIQUE,
  login         TEXT NOT NULL,
  avatar_url    TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL,
  last_login_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,          -- SHA-256 of the cookie value; the raw token is never stored
  user_id    INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
CREATE TABLE IF NOT EXISTS progress (
  user_id    INTEGER PRIMARY KEY,
  data       TEXT NOT NULL,             -- the Progress JSON from src/lib/game.ts
  version    INTEGER NOT NULL,          -- bumped on every save, for conflict detection
  updated_at TEXT NOT NULL
);
