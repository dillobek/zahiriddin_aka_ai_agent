"""Bot uchun umumiy narsalar: admin filtri, holatlar, tugmalar."""
from aiogram import F, Router
from aiogram.filters import BaseFilter
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import (InlineKeyboardButton, InlineKeyboardMarkup, KeyboardButton,
                           ReplyKeyboardMarkup, TelegramObject)

from app import users
from app.agents.registry import AGENTS, HANDOFFS


class IsAllowed(BaseFilter):
    """Ruxsat berilgan foydalanuvchi (admin paneldan yoki .env ADMIN_IDS)."""
    async def __call__(self, event: TelegramObject) -> bool:
        user = getattr(event, "from_user", None)
        return bool(user and users.is_allowed(user.id))


class IsAdmin(BaseFilter):
    async def __call__(self, event: TelegramObject) -> bool:
        user = getattr(event, "from_user", None)
        return bool(user and users.is_admin(user.id))


def admin_router(name: str, admin_only: bool = False) -> Router:
    """Shaxsiy chatda, faqat ruxsati bor foydalanuvchilar (admin_only=True bo'lsa — faqat adminlar) uchun router."""
    router = Router(name=name)
    access_filter = IsAdmin() if admin_only else IsAllowed()
    router.message.filter(F.chat.type == "private", access_filter)
    router.callback_query.filter(access_filter)
    return router


# ---------- holatlar ----------
class AgentChat(StatesGroup):
    chatting = State()       # data: agent
    montage_instruction = State()


class SecretaryAdmin(StatesGroup):
    prompt = State()
    test = State()


class PostFlow(StatesGroup):
    content = State()
    targets = State()
    time = State()


# ---------- tugmalar ----------
BTN_SECRETARY = "🤖 Sekretar"
BTN_PUBLISH = "📤 Kontent joylash"
BTN_STATUS = "⚙️ Holat"
BTN_MENU = "🏠 Menyu"
BTN_RESET = "♻️ Yangi suhbat"
BTN_MONTAGE = "🎬 Montaj qilish"
BTN_CLEAR_CLIPS = "🗑 Kliplarni tozalash"


MENU_BUTTONS = {BTN_SECRETARY, BTN_PUBLISH, BTN_STATUS, BTN_MENU} | {a.button for a in AGENTS.values()}


def main_menu(is_admin: bool = True) -> ReplyKeyboardMarkup:
    a = AGENTS
    rows = [
        [KeyboardButton(text=a["scenarist"].button), KeyboardButton(text=a["writer"].button)],
        [KeyboardButton(text=a["consultant"].button), KeyboardButton(text=a["editor"].button)],
        [KeyboardButton(text=BTN_SECRETARY), KeyboardButton(text=BTN_PUBLISH)] if is_admin
        else [KeyboardButton(text=BTN_PUBLISH)],
        [KeyboardButton(text=BTN_STATUS)],
    ]
    return ReplyKeyboardMarkup(keyboard=rows, resize_keyboard=True)


def agent_menu(agent_key: str) -> ReplyKeyboardMarkup:
    rows = [[KeyboardButton(text=BTN_RESET), KeyboardButton(text=BTN_MENU)]]
    if agent_key == "editor":
        rows.insert(0, [KeyboardButton(text=BTN_MONTAGE), KeyboardButton(text=BTN_CLEAR_CLIPS)])
    return ReplyKeyboardMarkup(keyboard=rows, resize_keyboard=True)


def handoff_kb(agent_key: str) -> InlineKeyboardMarkup | None:
    buttons = []
    for target in HANDOFFS.get(agent_key, []):
        if target == "publish":
            buttons.append(InlineKeyboardButton(text="📤 Navbatga qo'shish", callback_data=f"handoff:publish:{agent_key}"))
        else:
            ag = AGENTS[target]
            buttons.append(InlineKeyboardButton(text=f"➡️ {ag.emoji} {ag.title}ga",
                                                callback_data=f"handoff:{target}:{agent_key}"))
    return InlineKeyboardMarkup(inline_keyboard=[buttons]) if buttons else None
