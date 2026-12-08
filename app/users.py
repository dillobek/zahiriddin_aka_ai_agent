"""Botdan foydalanish ruxsatlari.

Rollar:
  admin — hamma narsa (agentlar, kontent joylash, sekretar boshqaruvi, ruxsat so'rovlarini tasdiqlash)
  user  — agentlar va kontent joylash
.env dagi ADMIN_IDS — har doim admin (paneldan o'chirib bo'lmaydi).
"""
from app import db
from app.config import ADMIN_IDS

ROLE_NAMES = {"admin": "Admin", "user": "Foydalanuvchi"}
STATUS_NAMES = {"pending": "So'rov yubordi", "active": "Ruxsat bor", "blocked": "Ruxsat olingan"}

_cache: dict[int, dict] = {}


async def load() -> None:
    rows = await db.fetchall("SELECT * FROM users")
    _cache.clear()
    _cache.update({r["tg_id"]: r for r in rows})


def is_owner(tg_id: int) -> bool:
    return tg_id in ADMIN_IDS


def is_allowed(tg_id: int) -> bool:
    if is_owner(tg_id):
        return True
    u = _cache.get(tg_id)
    return bool(u and u["status"] == "active")


def is_admin(tg_id: int) -> bool:
    if is_owner(tg_id):
        return True
    u = _cache.get(tg_id)
    return bool(u and u["status"] == "active" and u["role"] == "admin")


def get(tg_id: int) -> dict | None:
    return _cache.get(tg_id)


def admin_ids() -> set[int]:
    return set(ADMIN_IDS) | {i for i, u in _cache.items() if u["status"] == "active" and u["role"] == "admin"}


async def _save(tg_id: int, **fields) -> None:
    now = db.now_iso()
    existing = _cache.get(tg_id)
    if existing:
        sets = ", ".join(f"{k}=?" for k in fields)
        await db.execute(f"UPDATE users SET {sets}, updated_at=? WHERE tg_id=?", (*fields.values(), now, tg_id))
    else:
        data = {"full_name": "", "username": "", "role": "user", "status": "pending", "note": "", **fields}
        await db.execute(
            "INSERT INTO users(tg_id, full_name, username, role, status, note, created_at, updated_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (tg_id, data["full_name"], data["username"], data["role"], data["status"], data["note"], now, now),
        )
    row = await db.fetchone("SELECT * FROM users WHERE tg_id=?", (tg_id,))
    _cache[tg_id] = row


async def request_access(tg_id: int, full_name: str, username: str) -> bool:
    """Ruxsatsiz foydalanuvchi botga yozganda. Yangi so'rov bo'lsa True qaytaradi."""
    u = _cache.get(tg_id)
    if u is None:
        await _save(tg_id, full_name=full_name, username=username, status="pending")
        return True
    if u["full_name"] != full_name or u["username"] != username:
        await _save(tg_id, full_name=full_name, username=username)
    return False


async def grant(tg_id: int, role: str = "user", note: str | None = None) -> None:
    fields = {"status": "active", "role": role if role in ROLE_NAMES else "user"}
    if note is not None:
        fields["note"] = note
    await _save(tg_id, **fields)


async def revoke(tg_id: int) -> None:
    await _save(tg_id, status="blocked")


async def set_role(tg_id: int, role: str) -> None:
    if role in ROLE_NAMES and tg_id in _cache:
        await _save(tg_id, role=role)


async def delete(tg_id: int) -> None:
    await db.execute("DELETE FROM users WHERE tg_id=?", (tg_id,))
    _cache.pop(tg_id, None)


def list_all() -> list[dict]:
    order = {"pending": 0, "active": 1, "blocked": 2}
    return sorted(_cache.values(), key=lambda u: (order.get(u["status"], 9), u["created_at"]))
