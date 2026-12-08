"""/start, asosiy menyu, holat."""
from aiogram import F
from aiogram.filters import Command, CommandStart
from aiogram.fsm.context import FSMContext
from aiogram.types import Message

from app import settings_store as settings
from app import users
from app.agents.montage import ffmpeg_available
from app.ai import claude_cli, claude_client
from app.agents.registry import AGENTS, BUTTON_TO_AGENT
from app.bot.common import (BTN_MENU, BTN_STATUS, AgentChat, admin_router, agent_menu,
                            main_menu)
from app.config import PUBLIC_BASE_URL, admin_panel_url

router = admin_router("menu")

WELCOME = (
    "👋 AI agentlar boshqaruv paneli.\n\n"
    "🎬 Ssenarist — video ssenariylar\n"
    "✍️ Yozuvchi — post va matnlar\n"
    "💡 Maslahatchi — strategiya va g'oyalar\n"
    "🎞 Montajchi — montaj rejasi va avto-montaj\n"
    "🤖 Sekretar — Instagram/Telegram avto-javoblar\n"
    "📤 Kontent joylash — postlarni rejalashtirish\n\n"
    "Algoritm: Maslahatchi → Ssenarist → Yozuvchi/Montajchi → Kontent joylash. "
    "Har bir javob ostidagi tugmalar bilan natijani keyingi agentga uzatishingiz mumkin."
)


@router.message(CommandStart())
@router.message(Command("menu", "cancel"))
@router.message(F.text == BTN_MENU)
async def cmd_start(message: Message, state: FSMContext):
    await state.clear()
    await message.answer(WELCOME, reply_markup=main_menu(users.is_admin(message.from_user.id)))


@router.message(F.text.in_(BUTTON_TO_AGENT.keys()))
async def choose_agent(message: Message, state: FSMContext):
    agent = AGENTS[BUTTON_TO_AGENT[message.text]]
    data = await state.get_data()
    await state.clear()
    await state.set_state(AgentChat.chatting)
    await state.update_data(agent=agent.key, clips=data.get("clips", []))
    await message.answer(f"{agent.emoji} {agent.title} rejimi.\n\n{agent.intro}", reply_markup=agent_menu(agent.key))


def _mark(ok: bool) -> str:
    return "✅" if ok else "❌"


@router.message(F.text == BTN_STATUS)
@router.message(Command("status"))
async def status(message: Message):
    s = settings
    lines = [
        "⚙️ Ulanishlar holati\n",
        (f"{_mark(bool(claude_cli.executable()))} Claude — Pro obuna (Claude Code), model: {s.get('claude_cli_model')}"
         if claude_client.uses_subscription()
         else f"{_mark(s.is_set('anthropic_api_key'))} Claude — API, model: {s.get('claude_model')}"),
        f"{_mark(s.is_set('openai_api_key'))} OpenAI (sekretar) — model: {s.get('openai_model')}",
        f"{_mark(s.is_set('ig_user_id') and s.is_set('ig_access_token'))} Instagram",
        f"{_mark(s.is_set('tg_channel_id'))} Telegram kanal: {s.get('tg_channel_id') or '—'}",
        f"{_mark(bool(PUBLIC_BASE_URL))} PUBLIC_BASE_URL (Instagram webhook va media uchun)",
        f"{_mark(ffmpeg_available())} ffmpeg (avto-montaj uchun)",
    ]
    if users.is_admin(message.from_user.id):
        lines.append(f"\n🖥 Admin panel: {admin_panel_url()}")
    await message.answer("\n".join(lines))
