"""Sekretarni Telegram bot orqali boshqarish: yoqish/o'chirish, biznes ma'lumoti, sinov."""
from aiogram import F
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message
from aiogram.utils.chat_action import ChatActionSender

from app import settings_store as settings
from app.bot.common import BTN_SECRETARY, MENU_BUTTONS, SecretaryAdmin, admin_router
from app.secretary import service
from app.utils import split_text

router = admin_router("secretary_admin", admin_only=True)

TOGGLES = [
    ("sec_ig_dm", "Instagram direct"),
    ("sec_ig_comments", "Instagram komment"),
    ("sec_tg_business", "Telegram direct"),
    ("sec_tg_groups", "Telegram guruh"),
]


def _panel_kb() -> InlineKeyboardMarkup:
    rows = [[InlineKeyboardButton(text=("🟢 " if settings.get_bool(k) else "🔴 ") + name,
                                  callback_data=f"sec:toggle:{k}")] for k, name in TOGGLES]
    mode = "hammasiga" if settings.get("sec_group_mode") == "all" else "faqat belgilansa"
    rows += [
        [InlineKeyboardButton(text=f"👥 Guruhda: {mode}", callback_data="sec:mode")],
        [InlineKeyboardButton(text="✏️ Biznes ma'lumoti", callback_data="sec:prompt"),
         InlineKeyboardButton(text="👁 Ko'rish", callback_data="sec:show")],
        [InlineKeyboardButton(text="🧪 Sinab ko'rish", callback_data="sec:test")],
    ]
    return InlineKeyboardMarkup(inline_keyboard=rows)


async def _panel_text() -> str:
    stats = await service.stats_today()
    total = sum(stats.values())
    lines = ["🤖 Sekretar (OpenAI)", ""]
    if not settings.is_set("openai_api_key"):
        lines.append("⚠️ OpenAI kaliti ulanmagan — admin paneldan kiriting.\n")
    lines.append(f"📊 Bugun javoblar: {total}")
    for platform, n in stats.items():
        lines.append(f"   • {service.PLATFORM_NAMES.get(platform, platform)}: {n}")
    lines.append("\nTugmani bosib yoqing/o'chiring:")
    return "\n".join(lines)


@router.message(F.text == BTN_SECRETARY)
async def secretary_panel(message: Message, state: FSMContext):
    await state.clear()
    await message.answer(await _panel_text(), reply_markup=_panel_kb())


@router.callback_query(F.data.startswith("sec:toggle:"))
async def toggle(call: CallbackQuery):
    key = call.data.split(":", 2)[2]
    await settings.set(key, "0" if settings.get_bool(key) else "1")
    await call.message.edit_reply_markup(reply_markup=_panel_kb())
    await call.answer("Saqlandi")


@router.callback_query(F.data == "sec:mode")
async def toggle_mode(call: CallbackQuery):
    await settings.set("sec_group_mode", "mention" if settings.get("sec_group_mode") == "all" else "all")
    await call.message.edit_reply_markup(reply_markup=_panel_kb())
    await call.answer("Saqlandi")


@router.callback_query(F.data == "sec:show")
async def show_prompt(call: CallbackQuery):
    await call.answer()
    for chunk in split_text("📄 Joriy biznes ma'lumoti:\n\n" + settings.get("secretary_prompt")):
        await call.message.answer(chunk)


@router.callback_query(F.data == "sec:prompt")
async def ask_prompt(call: CallbackQuery, state: FSMContext):
    await call.answer()
    await state.set_state(SecretaryAdmin.prompt)
    await call.message.answer("Biznes haqida to'liq ma'lumotni yuboring: xizmatlar, narxlar, manzil, ish vaqti, "
                              "aloqa, ko'p beriladigan savollar va javoblari.\nBekor qilish: /cancel")


@router.message(SecretaryAdmin.prompt, F.text, ~F.text.in_(MENU_BUTTONS))
async def save_prompt(message: Message, state: FSMContext):
    await settings.set("secretary_prompt", message.text)
    await state.clear()
    await message.answer("✅ Biznes ma'lumoti saqlandi. Sekretar endi shu asosida javob beradi.")


@router.callback_query(F.data == "sec:test")
async def start_test(call: CallbackQuery, state: FSMContext):
    await call.answer()
    await state.set_state(SecretaryAdmin.test)
    await call.message.answer("🧪 Sinov rejimi: mijoz o'rnida yozing, sekretar javob beradi.\nChiqish: 🏠 Menyu yoki /cancel")


@router.message(SecretaryAdmin.test, F.text, ~F.text.in_(MENU_BUTTONS))
async def test_message(message: Message):
    async with ChatActionSender.typing(bot=message.bot, chat_id=message.chat.id):
        answer = await service.reply("test", str(message.from_user.id), message.text, message.from_user.full_name)
    await message.answer(answer or "⚠️ Javob olinmadi (OpenAI kaliti va modelini tekshiring).")
