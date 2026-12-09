from datetime import datetime, timezone
from typing import Any

import aiosqlite

from app.config import DB_PATH

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL DEFAULT ''
);

-- Claude agentlari bilan suhbat tarixi (admin <-> agent)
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
    role       TEXT NOT NULL,
    content    TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_secretary_history ON secretary_history(platform, chat_id, id);

-- Kontent joylovchi navbati
CREATE TABLE IF NOT EXISTS posts (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    text         TEXT NOT NULL DEFAULT '',
    media_path   TEXT,
    media_type   TEXT,              -- photo | video | NULL
    targets      TEXT NOT NULL,     -- "telegram,instagram"
    publish_at   TEXT NOT NULL,     -- UTC ISO
    status       TEXT NOT NULL DEFAULT 'scheduled', -- scheduled|publishing|published|partial|failed|cancelled
    result       TEXT NOT NULL DEFAULT '',
    done_targets TEXT NOT NULL DEFAULT '',  -- allaqachon joylangan manzillar (qayta joylamaslik uchun)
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
"""


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def to_iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


async def init_db() -> None:
    async with aiosqlite.connect(DB_PATH) as db:
        await db.executescript(SCHEMA)
        # Eski bazalar uchun migratsiya
        cur = await db.execute("PRAGMA table_info(posts)")
        columns = {row[1] for row in await cur.fetchall()}
        if "done_targets" not in columns:
            await db.execute("ALTER TABLE posts ADD COLUMN done_targets TEXT NOT NULL DEFAULT ''")
        await db.commit()


async def execute(sql: str, params: tuple = ()) -> int:
    async with aiosqlite.connect(DB_PATH) as db:
        cur = await db.execute(sql, params)
        await db.commit()
        return cur.lastrowid


async def fetchall(sql: str, params: tuple = ()) -> list[dict[str, Any]]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(sql, params)
        rows = await cur.fetchall()
        return [dict(r) for r in rows]


async def fetchone(sql: str, params: tuple = ()) -> dict[str, Any] | None:
    rows = await fetchall(sql, params)
    return rows[0] if rows else None
