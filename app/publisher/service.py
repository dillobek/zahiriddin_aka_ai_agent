"""Kontent joylovchi — AI ishlatmaydi. Navbatdagi postlarni vaqti kelganda joylaydi."""
import asyncio
import logging
import re
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from aiogram import Bot
from aiogram.types import FSInputFile

from app import db
from app import settings_store as settings
from app.config import PUBLIC_BASE_URL, TIMEZONE
from app.integrations import instagram
from app.utils import split_text

log = logging.getLogger(__name__)
TZ = ZoneInfo(TIMEZONE)
TARGET_NAMES = {"telegram": "Telegram kanal", "instagram": "Instagram"}
STATUS_NAMES = {
    "scheduled": "🕓 kutmoqda", "publishing": "⏳ joylanmoqda", "published": "✅ joylandi",
    "partial": "⚠️ qisman", "failed": "❌ xato", "cancelled": "🚫 bekor qilindi",
}


# ---------- vaqtni tushunish ----------
def parse_time(text: str) -> datetime | None:
    """'18:30', '09.12 18:30', '2026-12-09 18:30', '+30m', '+2h' formatlarini tushunadi.

    Tushunarsiz yoki mavjud bo'lmagan sana/vaqt (31.02, 25:00) uchun None qaytaradi.
    """
    try:
        return _parse_time(text)
    except (ValueError, OverflowError):
        return None


def _parse_time(text: str) -> datetime | None:
    text = text.strip().lower()
    now = datetime.now(TZ)
    m = re.fullmatch(r"\+(\d+)\s*(m|min|daq|h|soat)", text)
    if m:
        n = int(m.group(1))
        return now + (timedelta(minutes=n) if m.group(2) in ("m", "min", "daq") else timedelta(hours=n))
    m = re.fullmatch(r"(\d{1,2}):(\d{2})", text)
    if m:
        dt = now.replace(hour=int(m.group(1)), minute=int(m.group(2)), second=0, microsecond=0)
        return dt if dt > now else dt + timedelta(days=1)
    m = re.fullmatch(r"(\d{1,2})[./](\d{1,2})\s+(\d{1,2}):(\d{2})", text)
    if m:
        day, month, hh, mm = map(int, m.groups())
        dt = datetime(now.year, month, day, hh, mm, tzinfo=TZ)
        return dt if dt > now else dt.replace(year=now.year + 1)
    m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{2})", text)
    if m:
        y, mo, d, hh, mm = map(int, m.groups())
        return datetime(y, mo, d, hh, mm, tzinfo=TZ)
    return None


def fmt_local(iso: str) -> str:
    return datetime.fromisoformat(iso).astimezone(TZ).strftime("%d.%m.%Y %H:%M")


# ---------- navbat ----------
async def create_post(text: str, media_path: str | None, media_type: str | None,
                      targets: list[str], publish_at: datetime, user_id: int) -> int:
    return await db.execute(
        "INSERT INTO posts(text, media_path, media_type, targets, publish_at, status, created_by, created_at) "
        "VALUES(?,?,?,?,?, 'scheduled', ?, ?)",
        (text, media_path, media_type, ",".join(targets), db.to_iso(publish_at), user_id, db.now_iso()),
    )


async def list_posts(statuses: tuple[str, ...], limit: int = 20) -> list[dict]:
    marks = ",".join("?" * len(statuses))
    return await db.fetchall(
        f"SELECT * FROM posts WHERE status IN ({marks}) ORDER BY publish_at DESC LIMIT ?", (*statuses, limit)
    )


async def cancel(post_id: int) -> bool:
    row = await db.fetchone("SELECT status FROM posts WHERE id=?", (post_id,))
    if not row or row["status"] != "scheduled":
        return False
    await db.execute("UPDATE posts SET status='cancelled' WHERE id=?", (post_id,))
    return True


def validate(text: str, media_type: str | None, targets: list[str]) -> list[str]:
    problems = []
    if "telegram" in targets and not settings.get("tg_channel_id"):
        problems.append("Telegram kanal ulanmagan (admin panel → Telegram).")
    if "instagram" in targets:
        if not media_type:
            problems.append("Instagram faqat rasm yoki video bilan joylanadi.")
        if not PUBLIC_BASE_URL:
            problems.append("Instagram uchun .env da PUBLIC_BASE_URL kerak (media internetdan ochilishi shart).")
        if not (settings.get("ig_user_id") and settings.get("ig_access_token")):
            problems.append("Instagram ulanmagan (admin panel → Instagram).")
    return problems


# ---------- joylash ----------
async def _publish_telegram(bot: Bot, post: dict) -> str:
    channel = settings.get("tg_channel_id")
    if not channel:
        raise RuntimeError("Telegram kanal sozlanmagan")
    text = post["text"] or ""
    media_type, path = post["media_type"], post["media_path"]
    caption_fits = len(text) <= 1024
    if media_type in ("photo", "video") and path:
        send = bot.send_photo if media_type == "photo" else bot.send_video
        msg = await send(channel, FSInputFile(path), caption=text if caption_fits else None)
        if not caption_fits:
            for chunk in split_text(text):
                await bot.send_message(channel, chunk)
    else:
        msg = None
        for chunk in split_text(text):
            msg = await bot.send_message(channel, chunk)
    return f"message_id={msg.message_id}" if msg else "ok"


async def _publish_instagram(post: dict) -> str:
    if not post["media_path"] or not PUBLIC_BASE_URL:
        raise RuntimeError("Instagram uchun media va PUBLIC_BASE_URL kerak")
    url = f"{PUBLIC_BASE_URL}/media/{Path(post['media_path']).name}"
    media_id = await instagram.publish(url, post["text"] or "", post["media_type"])
    return f"media_id={media_id}"


async def publish(bot: Bot, post: dict) -> tuple[str, list[str]]:
    results, ok_count = [], 0
    targets = [t for t in post["targets"].split(",") if t]
    done = [t for t in (post.get("done_targets") or "").split(",") if t]
    for target in targets:
        name = TARGET_NAMES.get(target, target)
        if target in done:  # dastur qayta ishga tushishidan oldin joylangan — takrorlamaymiz
            ok_count += 1
            results.append(f"✅ {name}: avval joylangan")
            continue
        try:
            if target == "telegram":
                info = await _publish_telegram(bot, post)
            elif target == "instagram":
                info = await _publish_instagram(post)
            else:
                continue
            done.append(target)
            await db.execute("UPDATE posts SET done_targets=? WHERE id=?", (",".join(done), post["id"]))
            ok_count += 1
            results.append(f"✅ {name}: {info}")
        except Exception as e:
            log.exception("Joylashda xato (%s)", target)
            results.append(f"❌ {name}: {e}")
    status = "published" if ok_count == len(targets) else ("partial" if ok_count else "failed")
    return status, results


async def _notify(bot: Bot, post: dict, status: str, results: list[str]) -> None:
    if not post.get("created_by"):
        return
    text = f"📤 Post #{post['id']} — {STATUS_NAMES[status]}\n" + "\n".join(results)
    try:
        await bot.send_message(post["created_by"], text)
    except Exception:
        log.warning("Adminga xabar yuborilmadi")


async def run_post(bot: Bot, post: dict) -> None:
    await db.execute("UPDATE posts SET status='publishing' WHERE id=?", (post["id"],))
    try:
        status, results = await publish(bot, post)
    except Exception as e:  # kutilmagan xato — post "publishing" da osilib qolmasin
        log.exception("Post #%s joylanmadi", post["id"])
        status, results = "failed", [f"❌ {e}"]
    await db.execute(
        "UPDATE posts SET status=?, result=?, published_at=? WHERE id=?",
        (status, "\n".join(results), db.now_iso(), post["id"]),
    )
    await _notify(bot, post, status, results)


_running: set[asyncio.Task] = set()  # hozir joylanayotgan postlar (GC yig'ib olmasligi uchun)


async def scheduler_loop(manager, interval: int = 20) -> None:
    """manager — BotManager: bot tokeni almashsa ham doim joriy bot ishlatiladi.

    Har bir post alohida vazifada joylanadi: uzoq kutadigan Instagram videosi boshqa postlarni to'xtatmaydi.
    """
    # Dastur o'chib qolganda "publishing" holatida qolganlarni qaytaramiz.
    # Joylanib bo'lgan manzillar done_targets da — ular qayta joylanmaydi.
    await db.execute("UPDATE posts SET status='scheduled' WHERE status='publishing'")
    log.info("Kontent joylovchi ishga tushdi")
    while True:
        bot = manager.bot
        if bot is None:  # bot ishlamayapti (token yo'q) — kutamiz
            await asyncio.sleep(interval)
            continue
        try:
            due = await db.fetchall(
                "SELECT * FROM posts WHERE status='scheduled' AND publish_at <= ? ORDER BY publish_at",
                (db.now_iso(),),
            )
            for post in due:
                # Keyingi tekshiruvda yana olinmasligi uchun holatni darhol o'zgartiramiz
                await db.execute("UPDATE posts SET status='publishing' WHERE id=?", (post["id"],))
                task = asyncio.create_task(run_post(bot, post), name=f"post-{post['id']}")
                _running.add(task)
                task.add_done_callback(_running.discard)
        except Exception:
            log.exception("Scheduler xatosi")
        await asyncio.sleep(interval)
