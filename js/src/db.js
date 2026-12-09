// SQLite (Node'ning o'z node:sqlite moduli — qo'shimcha kutubxona va kompilyatsiya kerak emas)
import { DatabaseSync } from "node:sqlite";

import { DB_PATH } from "./config.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT ''
);

-- Claude agentlari bilan suhbat tarixi (foydalanuvchi <-> agent)
CREATE TABLE IF NOT EXISTS agent_history (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  agent      TEXT NOT NULL,
  role       TEXT NOT NULL,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_agent_history ON agent_history(user_id, agent, id);

-- Sekretar suhbatlari (mijoz <-> sekretar)
CREATE TABLE IF NOT EXISTS secretary_history (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  platform   TEXT NOT NULL,
  chat_id    TEXT NOT NULL,
  user_name  TEXT NOT NULL DEFAULT '',
  role       TEXT NOT NULL,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_secretary_history ON secretary_history(platform, chat_id, id);
CREATE INDEX IF NOT EXISTS ix_secretary_created ON secretary_history(created_at);

-- Kontent joylovchi navbati
CREATE TABLE IF NOT EXISTS posts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  text         TEXT NOT NULL DEFAULT '',
  media_path   TEXT,
  media_type   TEXT,                               -- photo | video | NULL
  targets      TEXT NOT NULL,                      -- "telegram,instagram"
  publish_at   TEXT NOT NULL,                      -- UTC ISO
  status       TEXT NOT NULL DEFAULT 'scheduled',  -- scheduled|publishing|published|partial|failed|cancelled
  result       TEXT NOT NULL DEFAULT '',
  done_targets TEXT NOT NULL DEFAULT '',           -- joylanib bo'lgan manzillar (qayta joylamaslik uchun)
  created_by   INTEGER,
  created_at   TEXT NOT NULL,
  published_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_posts_status ON posts(status, publish_at);

-- Botdan foydalanish ruxsatlari
CREATE TABLE IF NOT EXISTS users (
  tg_id      INTEGER PRIMARY KEY,
  full_name  TEXT NOT NULL DEFAULT '',
  username   TEXT NOT NULL DEFAULT '',
  role       TEXT NOT NULL DEFAULT 'user',     -- admin | user
  status     TEXT NOT NULL DEFAULT 'pending',  -- pending | active | blocked
  note       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Panel va tizim hodisalari (faollik lentasi)
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  kind       TEXT NOT NULL,
  message    TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_events_created ON events(created_at);
`;

let db;

export function initDb() {
  db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  const postColumns = db.prepare("PRAGMA table_info(posts)").all();
  if (!postColumns.some(({ name }) => name === "done_targets")) {
    db.exec("ALTER TABLE posts ADD COLUMN done_targets TEXT NOT NULL DEFAULT ''");
  }
  return db;
}

export function closeDb() {
  db?.close();
  db = undefined;
}

export const nowIso =() => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
export const toIso = (date) => date.toISOString().replace(/\.\d{3}Z$/, "Z");

/** INSERT/UPDATE/DELETE. Yangi qator ID sini qaytaradi. */
export function run(sql, ...params) {
  const res = db.prepare(sql).run(...params);
  return Number(res.lastInsertRowid);
}

export function all(sql, ...params) {
  return db.prepare(sql).all(...params);
}

export function get(sql, ...params) {
  return db.prepare(sql).get(...params) ?? null;
}

export function logEvent(kind, message) {
  run("INSERT INTO events(kind, message, created_at) VALUES(?,?,?)", kind, String(message).slice(0, 500), nowIso());
}
