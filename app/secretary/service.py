"""Sekretar: mijozlarga OpenAI orqali avtomatik javob beradi."""
import logging
from datetime import datetime, timezone

from app import db
from app import settings_store as settings
from app.ai import ConfigError, openai_client

log = logging.getLogger(__name__)

HISTORY_LIMIT = 12

PLATFORM_NAMES = {
    "ig_dm": "Instagram direct",
    "ig_comment": "Instagram komment",
    "tg_group": "Telegram guruh",
    "tg_business": "Telegram direct",
    "test": "Test",
}

BASE_RULES = (
    "Sen kompaniyaning onlayn sekretari (administrator)san. Mijozlarga xushmuomala, qisqa va aniq javob ber. "
    "Mijoz qaysi tilda yozsa (o'zbek, rus, ingliz), o'sha tilda javob ber. "
    "Faqat quyidagi biznes ma'lumotiga tayan. Bilmagan narsangni o'ylab topma — "
    "'Bu bo'yicha menejerimiz tez orada siz bilan bog'lanadi' de. "
    "Javob odatda 1-4 gapdan oshmasin. Markdown ishlatma. O'zingni sun'iy intellekt deb tanishtirma, "
    "lekin to'g'ridan-to'g'ri so'rashsa, yolg'on gapirma."
)

COMMENT_RULES = (
    "\n\nBu ochiq izohga (kommentga) javob: juda qisqa yoz (1-2 gap), narx yoki shaxsiy ma'lumotlarni "
    "batafsil yozma, batafsil ma'lumot uchun directga yozishni taklif qil."
)


def _system(platform: str) -> str:
    text = BASE_RULES + "\n\nBiznes haqida ma'lumot:\n" + settings.get("secretary_prompt")
    if platform == "ig_comment":
        text += COMMENT_RULES
    return text


async def reply(platform: str, chat_id: str, text: str, user_name: str | None = None) -> str | None:
    """Mijoz xabariga javob qaytaradi. Sozlanmagan bo'lsa None."""
    text = (text or "").strip()
    if not text:
        return None
    rows = await db.fetchall(
        "SELECT role, content FROM secretary_history WHERE platform=? AND chat_id=? ORDER BY id DESC LIMIT ?",
        (platform, chat_id, HISTORY_LIMIT),
    )
    rows.reverse()
    messages = [{"role": "system", "content": _system(platform)}]
    messages += [{"role": r["role"], "content": r["content"]} for r in rows]
    user_content = f"[{user_name}]: {text}" if user_name else text
    messages.append({"role": "user", "content": user_content})
    try:
        answer = await openai_client.chat(messages)
    except ConfigError as e:
        log.warning("Sekretar ishlamadi: %s", e)
        return None
    except Exception:
        log.exception("OpenAI xatosi")
        return None
    if not answer:
        return None
    now = db.now_iso()
    await db.execute(
        "INSERT INTO secretary_history(platform, chat_id, role, content, created_at) VALUES(?,?,?,?,?)",
        (platform, chat_id, "user", user_content, now),
    )
    await db.execute(
        "INSERT INTO secretary_history(platform, chat_id, role, content, created_at) VALUES(?,?,?,?,?)",
        (platform, chat_id, "assistant", answer, now),
    )
    return answer


async def stats_today() -> dict[str, int]:
    start = datetime.now(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
    rows = await db.fetchall(
        "SELECT platform, COUNT(*) AS n FROM secretary_history "
        "WHERE role='assistant' AND created_at >= ? GROUP BY platform",
        (db.to_iso(start),),
    )
    return {r["platform"]: r["n"] for r in rows}
