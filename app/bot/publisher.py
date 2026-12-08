"""Kontent joylash: post yaratish, rejalashtirish, navbat (AI ishlatilmaydi)."""
import uuid
from datetime import datetime

from aiogram import Bot, F
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message

from app.bot.common import BTN_PUBLISH, MENU_BUTTONS, PostFlow, admin_router
from app.config import POSTS_MEDIA_DIR
from app.publisher import service
from app.publisher.service import STATUS_NAMES, TARGET_NAMES, TZ

router = admin_router("publisher")
MAX_TG_DOWNLOAD = 20 * 1024 * 1024


def _kb(rows: list[list[tuple[str, str]]]) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[
        [InlineKeyboardButton(text=t, callback_data=d) for t, d in row] for row in rows
    ])


@router.message(F.text == BTN_PUBLISH)
async def publish_menu(message: Message, state: FSMContext):
    await state.clear()
    await message.answer("📤 Kontent joylovchi", reply_markup=_kb([
        [("➕ Yangi post", "post:new")],
        [("📋 Navbat", "post:queue"), ("📜 Tarix", "post:history")],
    ]))


async def start_post_flow(message: Message, state: FSMContext, prefill: str | None = None):
    await state.clear()
    await state.set_state(PostFlow.content)
    await state.update_data(prefill=prefill or "")
    if prefill:
        await message.answer(
            "✍️ Post matni Yozuvchidan olindi.\nEndi rasm yoki video yuboring (caption shart emas), "
            "yoki faqat matn bilan davom eting.",
            reply_markup=_kb([[("➡️ Mediasiz davom etish", "post:nomedia")]]),
        )
    else:
        await message.answer("Post kontentini yuboring: matn, yoki rasm/video + caption.")


@router.callback_query(F.data == "post:new")
async def new_post(call: CallbackQuery, state: FSMContext):
    await call.answer()
    await start_post_flow(call.message, state)


# ---------- 1. kontent ----------
async def _to_targets(message: Message, state: FSMContext, text: str, media_path=None, media_type=None):
    targets = ["telegram"] + (["instagram"] if media_type else [])
    await state.update_data(text=text, media_path=media_path, media_type=media_type, targets=targets)
    await state.set_state(PostFlow.targets)
    preview = (text[:300] + "…") if len(text) > 300 else text
    media_note = {"photo": "🖼 rasm", "video": "🎥 video"}.get(media_type, "📝 faqat matn")
    await message.answer(f"Post: {media_note}\n\n{preview or '(matnsiz)'}\n\nQayerga joylansin?",
                         reply_markup=_targets_kb(targets))


def _targets_kb(selected: list[str]) -> InlineKeyboardMarkup:
    row = [(("✅ " if t in selected else "▫️ ") + name, f"post:t:{t}") for t, name in TARGET_NAMES.items()]
    return _kb([row, [("➡️ Davom etish", "post:t:done")]])


@router.message(PostFlow.content, F.photo)
async def content_photo(message: Message, state: FSMContext, bot: Bot):
    path = POSTS_MEDIA_DIR / f"{uuid.uuid4().hex}.jpg"
    await bot.download(message.photo[-1], destination=str(path))
    data = await state.get_data()
    await _to_targets(message, state, message.caption or data.get("prefill", ""), str(path), "photo")


@router.message(PostFlow.content, F.video)
async def content_video(message: Message, state: FSMContext, bot: Bot):
    if message.video.file_size and message.video.file_size > MAX_TG_DOWNLOAD:
        await message.answer("⚠️ Video 20 MB dan katta — bot uni yuklab ololmaydi. Kichikroq video yuboring.")
        return
    path = POSTS_MEDIA_DIR / f"{uuid.uuid4().hex}.mp4"
    await bot.download(message.video, destination=str(path))
    data = await state.get_data()
    await _to_targets(message, state, message.caption or data.get("prefill", ""), str(path), "video")


@router.message(PostFlow.content, F.text, ~F.text.in_(MENU_BUTTONS))
async def content_text(message: Message, state: FSMContext):
    await _to_targets(message, state, message.text)


@router.message(PostFlow.content)
async def content_other(message: Message):
    await message.answer("Matn, rasm (photo) yoki video yuboring. Faylni «hujjat» sifatida emas, oddiy yuboring.")


@router.callback_query(PostFlow.content, F.data == "post:nomedia")
async def content_nomedia(call: CallbackQuery, state: FSMContext):
    await call.answer()
    data = await state.get_data()
    await _to_targets(call.message, state, data.get("prefill", ""))


# ---------- 2. manzillar ----------
@router.callback_query(PostFlow.targets, F.data.startswith("post:t:"))
async def toggle_target(call: CallbackQuery, state: FSMContext):
    key = call.data.split(":")[2]
    data = await state.get_data()
    targets: list[str] = data.get("targets", [])
    if key != "done":
        targets = [t for t in targets if t != key] if key in targets else targets + [key]
        await state.update_data(targets=targets)
        await call.message.edit_reply_markup(reply_markup=_targets_kb(targets))
        await call.answer()
        return
    if not targets:
        await call.answer("Kamida bitta manzil tanlang", show_alert=True)
        return
    problems = service.validate(data.get("text", ""), data.get("media_type"), targets)
    if problems:
        await call.answer()
        await call.message.answer("⚠️ " + "\n⚠️ ".join(problems) + "\n\nManzillarni o'zgartiring yoki sozlamalarni to'g'rilang.")
        return
    await call.answer()
    await state.set_state(PostFlow.time)
    await call.message.answer(
        "🕓 Qachon joylansin?\n\nVaqtni yozing:\n"
        "• 18:30 — bugun (o'tgan bo'lsa ertaga)\n• 09.12 18:30\n• 2026-12-09 18:30\n• +30m yoki +2h",
        reply_markup=_kb([[("⚡ Hozir", "post:now")]]),
    )


# ---------- 3. vaqt ----------
async def _save(message: Message, state: FSMContext, user_id: int, when: datetime, bot: Bot):
    data = await state.get_data()
    post_id = await service.create_post(data.get("text", ""), data.get("media_path"), data.get("media_type"),
                                        data["targets"], when, user_id)
    await state.clear()
    where = ", ".join(TARGET_NAMES[t] for t in data["targets"])
    await message.answer(f"✅ Post #{post_id} navbatga qo'shildi.\n📍 {where}\n🕓 {when.astimezone(TZ):%d.%m.%Y %H:%M}\n\n"
                         "Joylangach sizga xabar beraman.")


@router.callback_query(PostFlow.time, F.data == "post:now")
async def time_now(call: CallbackQuery, state: FSMContext, bot: Bot):
    await call.answer()
    await _save(call.message, state, call.from_user.id, datetime.now(TZ), bot)


@router.message(PostFlow.time, F.text, ~F.text.in_(MENU_BUTTONS))
async def time_text(message: Message, state: FSMContext, bot: Bot):
    when = service.parse_time(message.text)
    if not when:
        await message.answer("Vaqtni tushunmadim. Masalan: 18:30 yoki 09.12 18:30")
        return
    if when < datetime.now(TZ):
        await message.answer("Bu vaqt o'tib ketgan. Kelajakdagi vaqtni kiriting.")
        return
    await _save(message, state, message.from_user.id, when, bot)


# ---------- navbat va tarix ----------
@router.callback_query(F.data == "post:queue")
async def queue(call: CallbackQuery):
    await call.answer()
    posts = await service.list_posts(("scheduled", "publishing"), limit=30)
    if not posts:
        await call.message.answer("📋 Navbat bo'sh.")
        return
    posts.sort(key=lambda p: p["publish_at"])
    lines, buttons = ["📋 Navbatdagi postlar:\n"], []
    for p in posts:
        preview = (p["text"] or "(matnsiz)").replace("\n", " ")[:50]
        lines.append(f"#{p['id']} — {service.fmt_local(p['publish_at'])} — {p['targets']}\n   {preview}")
        if p["status"] == "scheduled":
            buttons.append([(f"❌ #{p['id']} bekor qilish", f"post:cancel:{p['id']}")])
    await call.message.answer("\n".join(lines), reply_markup=_kb(buttons) if buttons else None)


@router.callback_query(F.data.startswith("post:cancel:"))
async def cancel_post(call: CallbackQuery):
    post_id = int(call.data.split(":")[2])
    ok = await service.cancel(post_id)
    await call.answer("Bekor qilindi" if ok else "Bekor qilib bo'lmaydi", show_alert=not ok)
    if ok:
        await call.message.answer(f"🚫 Post #{post_id} bekor qilindi.")


@router.callback_query(F.data == "post:history")
async def history(call: CallbackQuery):
    await call.answer()
    posts = await service.list_posts(("published", "partial", "failed", "cancelled"), limit=10)
    if not posts:
        await call.message.answer("📜 Tarix bo'sh.")
        return
    lines = ["📜 Oxirgi postlar:\n"]
    for p in posts:
        lines.append(f"#{p['id']} {STATUS_NAMES.get(p['status'], p['status'])} — {service.fmt_local(p['publish_at'])}")
        if p["result"]:
            lines.append("   " + p["result"].replace("\n", "\n   "))
    await call.message.answer("\n".join(lines)[:4000])
