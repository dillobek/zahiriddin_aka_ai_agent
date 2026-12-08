"""Claude agentlari bilan suhbat, agentlar orasida uzatish va avto-montaj."""
import logging
import shutil
import uuid

from aiogram import Bot, F
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, FSInputFile, Message
from aiogram.utils.chat_action import ChatActionSender

from app.agents import montage
from app.agents.prompts import HANDOFF_PROMPTS
from app.agents.registry import AGENTS
from app.ai import ConfigError
from app.bot.common import (BTN_CLEAR_CLIPS, BTN_MONTAGE, BTN_RESET, MENU_BUTTONS, AgentChat,
                            admin_router, agent_menu, handoff_kb)
from app.bot.publisher import start_post_flow
from app.config import MONTAGE_DIR
from app.utils import split_text

log = logging.getLogger(__name__)
router = admin_router("agents")

MAX_TG_DOWNLOAD = 20 * 1024 * 1024   # Bot API yuklab olish chegarasi
MAX_TG_UPLOAD = 50 * 1024 * 1024


async def run_agent(bot: Bot, chat_id: int, user_id: int, agent_key: str, text: str) -> None:
    agent = AGENTS[agent_key]
    try:
        async with ChatActionSender.typing(bot=bot, chat_id=chat_id):
            answer = await agent.chat(user_id, text)
    except ConfigError as e:
        await bot.send_message(chat_id, f"⚠️ {e}")
        return
    except Exception as e:
        log.exception("Agent xatosi")
        await bot.send_message(chat_id, f"❌ {agent.title} xatosi: {e}")
        return
    chunks = split_text(answer)
    for chunk in chunks[:-1]:
        await bot.send_message(chat_id, chunk)
    await bot.send_message(chat_id, chunks[-1], reply_markup=handoff_kb(agent_key))


# ---------- suhbat ----------
@router.message(AgentChat.chatting, F.text == BTN_RESET)
async def reset(message: Message, state: FSMContext):
    data = await state.get_data()
    await AGENTS[data["agent"]].reset(message.from_user.id)
    await message.answer("♻️ Suhbat tarixi tozalandi. Yangi mavzuni yozing.")


@router.callback_query(F.data.startswith("handoff:"))
async def handoff(call: CallbackQuery, state: FSMContext, bot: Bot):
    _, target, source = call.data.split(":")
    await call.answer()
    last = await AGENTS[source].last_answer(call.from_user.id)
    if not last:
        await call.message.answer("Uzatish uchun javob topilmadi.")
        return
    if target == "publish":
        await start_post_flow(call.message, state, prefill=last)
        return
    agent = AGENTS[target]
    await state.set_state(AgentChat.chatting)
    await state.update_data(agent=target)
    await call.message.answer(f"{agent.emoji} {agent.title}ga uzatildi...", reply_markup=agent_menu(target))
    await run_agent(bot, call.message.chat.id, call.from_user.id, target,
                    HANDOFF_PROMPTS[target].format(text=last))


# ---------- montaj ----------
def _user_dir(user_id: int):
    d = MONTAGE_DIR / str(user_id)
    d.mkdir(parents=True, exist_ok=True)
    return d


@router.message(AgentChat.chatting, F.video | F.video_note | F.document.mime_type.startswith("video/"))
async def receive_clip(message: Message, state: FSMContext, bot: Bot):
    data = await state.get_data()
    if data.get("agent") != "editor":
        await message.answer("Videolarni 🎞 Montajchi rejimida yuboring.")
        return
    media = message.video or message.video_note or message.document
    if media.file_size and media.file_size > MAX_TG_DOWNLOAD:
        await message.answer("⚠️ Fayl 20 MB dan katta — Telegram bot API uni yuklab ololmaydi. Siqib yuboring.")
        return
    if not montage.ffmpeg_available():
        await message.answer("⚠️ ffmpeg o'rnatilmagan — avto-montaj ishlamaydi. Montaj rejasini matn orqali so'rashingiz mumkin.")
        return
    path = _user_dir(message.from_user.id) / f"clip_{uuid.uuid4().hex[:8]}.mp4"
    await bot.download(media, destination=str(path))
    try:
        info = await montage.probe(path)
    except Exception as e:
        await message.answer(f"❌ Videoni o'qib bo'lmadi: {e}")
        return
    clips = data.get("clips", []) + [{"path": str(path), **info}]
    await state.update_data(clips=clips)
    await message.answer(f"📥 Klip {len(clips)} qabul qilindi ({info['duration']} s). "
                         f"Yana yuboring yoki «{BTN_MONTAGE}» ni bosing.")


@router.message(AgentChat.chatting, F.text == BTN_CLEAR_CLIPS)
async def clear_clips(message: Message, state: FSMContext):
    await state.update_data(clips=[])
    shutil.rmtree(_user_dir(message.from_user.id), ignore_errors=True)
    await message.answer("🗑 Kliplar o'chirildi.")


@router.message(AgentChat.chatting, F.text == BTN_MONTAGE)
async def ask_instruction(message: Message, state: FSMContext):
    data = await state.get_data()
    if not data.get("clips"):
        await message.answer("Avval montaj uchun video kliplarni yuboring.")
        return
    await state.set_state(AgentChat.montage_instruction)
    await message.answer(
        f"{len(data['clips'])} ta klip bor. Montaj bo'yicha talabingizni yozing.\n"
        "Masalan: «30 soniyalik dinamik Reels, eng qiziq joylari, 2-klip bilan boshlansin».\n"
        "Talab bo'lmasa «-» yuboring."
    )


@router.message(AgentChat.montage_instruction, F.text, ~F.text.in_(MENU_BUTTONS))
async def do_montage(message: Message, state: FSMContext, bot: Bot):
    data = await state.get_data()
    await state.set_state(AgentChat.chatting)
    instruction = message.text if message.text.strip() != "-" else "Talab yo'q, o'zing eng yaxshisini qil."
    clips = data.get("clips", [])
    status = await message.answer("🧠 Claude montaj rejasini tuzmoqda...")
    try:
        async with ChatActionSender.upload_video(bot=bot, chat_id=message.chat.id):
            plan = await montage.build_plan(clips, instruction)
            segs = "\n".join(f"• Klip {s['clip'] + 1}: {s['start']:.1f}–{s['end']:.1f} s" for s in plan["segments"])
            await status.edit_text(f"✂️ Reja ({plan['format']}):\n{segs}\n\n{plan['note']}\n\n⏳ ffmpeg render qilmoqda...")
            output = await montage.render(clips, plan, _user_dir(message.from_user.id))
    except ConfigError as e:
        await message.answer(f"⚠️ {e}")
        return
    except Exception as e:
        log.exception("Montaj xatosi")
        await message.answer(f"❌ Montaj xatosi: {e}")
        return
    if output.stat().st_size > MAX_TG_UPLOAD:
        await message.answer(f"✅ Tayyor, lekin fayl 50 MB dan katta — botdan yuborib bo'lmaydi.\nFayl: {output}")
        return
    await message.answer_video(FSInputFile(output), caption="✅ Montaj tayyor")


@router.message(AgentChat.chatting, F.text, ~F.text.in_(MENU_BUTTONS))
async def chat(message: Message, state: FSMContext, bot: Bot):
    data = await state.get_data()
    await run_agent(bot, message.chat.id, message.from_user.id, data["agent"], message.text)
