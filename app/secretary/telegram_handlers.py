"""Telegram'da sekretar: guruhlar va Telegram Business (shaxsiy direct) avto-javoblari."""
import logging

from aiogram import Bot, F, Router
from aiogram.enums import ChatAction
from aiogram.types import BusinessConnection, Message

from app import settings_store as settings
from app.secretary import service

log = logging.getLogger(__name__)
router = Router(name="secretary_telegram")

_owners: dict[str, int] = {}  # business_connection_id -> akkaunt egasi ID


async def _owner_id(bot: Bot, connection_id: str) -> int | None:
    if connection_id not in _owners:
        try:
            conn = await bot.get_business_connection(connection_id)
            _owners[connection_id] = conn.user.id
        except Exception:
            log.exception("Business connection olinmadi")
            return None
    return _owners[connection_id]


@router.business_connection()
async def on_business_connection(conn: BusinessConnection):
    _owners[conn.id] = conn.user.id
    log.info("Telegram Business ulanishi: %s (enabled=%s)", conn.user.id, conn.is_enabled)


@router.business_message(F.text)
async def on_business_message(message: Message, bot: Bot):
    if not settings.get_bool("sec_tg_business"):
        return
    owner = await _owner_id(bot, message.business_connection_id)
    if not message.from_user or message.from_user.id == owner:
        return  # egasining o'zi yozgan xabar
    answer = await service.reply("tg_business", str(message.chat.id), message.text,
                                 message.from_user.full_name)
    if answer:
        await bot.send_message(message.chat.id, answer, business_connection_id=message.business_connection_id)


@router.message(F.chat.type.in_({"group", "supergroup"}), F.text)
async def on_group_message(message: Message, bot: Bot):
    if not settings.get_bool("sec_tg_groups") or not message.from_user or message.from_user.is_bot:
        return
    me = await bot.me()
    text = message.text
    mention = f"@{me.username}".lower()
    mentioned = mention in text.lower()
    replied_to_bot = bool(
        message.reply_to_message and message.reply_to_message.from_user
        and message.reply_to_message.from_user.id == me.id
    )
    if settings.get("sec_group_mode") != "all" and not (mentioned or replied_to_bot):
        return
    if text.startswith("/"):
        return
    clean = text.replace(f"@{me.username}", "").strip() or text
    await bot.send_chat_action(message.chat.id, ChatAction.TYPING)
    # Har bir mijoz uchun alohida kontekst: guruhdagi boshqa odamlarning suhbati aralashmaydi
    history_key = f"{message.chat.id}:{message.from_user.id}"
    answer = await service.reply("tg_group", history_key, clean, message.from_user.full_name)
    if answer:
        await message.reply(answer)
