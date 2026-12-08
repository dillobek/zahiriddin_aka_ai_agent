from aiogram import Bot, Dispatcher, F, Router
from aiogram.fsm.storage.memory import MemoryStorage
from aiogram.types import (CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message)

from app import users
from app.bot import agents, menu, publisher, secretary_admin
from app.bot.common import IsAdmin
from app.secretary import telegram_handlers

fallback = Router(name="fallback")
access = Router(name="access")


def _request_kb(tg_id: int) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[
        InlineKeyboardButton(text="✅ Ruxsat berish", callback_data=f"acc:grant:{tg_id}"),
        InlineKeyboardButton(text="🚫 Rad etish", callback_data=f"acc:revoke:{tg_id}"),
    ]])


@fallback.message(F.chat.type == "private")
async def fallback_private(message: Message, bot: Bot):
    user = message.from_user
    if not user:
        return
    if users.is_allowed(user.id):
        await message.answer("Menyudan bo'limni tanlang yoki /start bosing.")
        return
    existing = users.get(user.id)
    if existing and existing["status"] == "blocked":
        await message.answer("⛔ Sizda bu botdan foydalanish ruxsati yo'q.")
        return
    is_new = await users.request_access(user.id, user.full_name, user.username or "")
    await message.answer(
        "🔒 Bu bot yopiq. Ruxsat so'rovingiz adminga yuborildi.\n"
        f"Sizning Telegram ID: {user.id}\nRuxsat berilganda sizga xabar keladi."
    )
    if is_new:
        text = (f"🔔 Yangi ruxsat so'rovi:\n{user.full_name}"
                f"{' (@' + user.username + ')' if user.username else ''}\nID: {user.id}")
        for admin_id in users.admin_ids():
            try:
                await bot.send_message(admin_id, text, reply_markup=_request_kb(user.id))
            except Exception:
                pass


@access.callback_query(F.data.startswith("acc:"), IsAdmin())
async def access_decision(call: CallbackQuery, bot: Bot):
    _, action, raw_id = call.data.split(":")
    tg_id = int(raw_id)
    if action == "grant":
        await users.grant(tg_id, "user")
        await notify_access(bot, tg_id, True)
        result = "✅ Ruxsat berildi"
    else:
        await users.revoke(tg_id)
        result = "🚫 Rad etildi"
    await call.answer(result)
    await call.message.edit_text(f"{call.message.text}\n\n{result} ({call.from_user.full_name})")


async def notify_access(bot: Bot | None, tg_id: int, granted: bool) -> None:
    if bot is None:
        return
    text = ("✅ Sizga botdan foydalanish ruxsati berildi. /start bosing." if granted
            else "⛔ Botdan foydalanish ruxsatingiz olib qo'yildi.")
    try:
        await bot.send_message(tg_id, text)
    except Exception:
        pass


def create_dispatcher() -> Dispatcher:
    dp = Dispatcher(storage=MemoryStorage())
    # Tartib muhim: menyu tugmalari har qanday holatda ishlashi uchun birinchi
    dp.include_routers(
        access,
        menu.router,
        secretary_admin.router,
        publisher.router,
        agents.router,
        telegram_handlers.router,  # guruh va business xabarlari (sekretar)
        fallback,
    )
    return dp
