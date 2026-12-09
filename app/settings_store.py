"""Ulanish sozlamalari: DB da saqlanadi, admin paneldan o'zgartiriladi.

Qiymat topish tartibi: DB -> .env -> default.
"""
import os

from app import db

DEFAULT_SECRETARY_PROMPT = (
    "Biz — [Kompaniya nomi]. Xizmatlarimiz: ...\n"
    "Narxlar: ...\n"
    "Ish vaqti: Du-Sha 9:00-18:00\n"
    "Manzil: ...\n"
    "Telefon: +998 ...\n"
    "Buyurtma berish uchun: ism va telefon raqamini so'rang."
)

# group -> fields
FIELDS: list[dict] = [
    # Telegram bot
    {"key": "bot_token", "label": "Telegram bot tokeni (@BotFather)", "group": "Telegram bot", "secret": True, "env": "BOT_TOKEN",
     "help": "Saqlanganda token tekshiriladi va bot yangi token bilan qayta ishga tushadi"},
    # Claude
    {"key": "claude_backend", "label": "Claude'ga ulanish usuli", "group": "Claude (agentlar)", "type": "select",
     "default": "subscription",
     "options": [("subscription", "Pro/Max obuna (Claude bilan kirish)"), ("api", "API kaliti")]},
    {"key": "claude_oauth_token", "label": "Claude token (obuna rejimi, server uchun)", "group": "Claude (agentlar)",
     "secret": True, "env": "CLAUDE_CODE_OAUTH_TOKEN",
     "help": "O'z kompyuteringizda `claude setup-token` ni bajaring, brauzerda Claude akkauntingiz bilan "
             "kiring va chiqqan sk-ant-oat... tokenni shu yerga kiriting. Taxminan 1 yil amal qiladi"},
    {"key": "claude_cli_model", "label": "Model (obuna rejimi)", "group": "Claude (agentlar)", "default": "sonnet",
     "help": "sonnet (tez, limitni kam sarflaydi) yoki opus (eng kuchli)"},
    {"key": "anthropic_api_key", "label": "Anthropic API kaliti (API rejimi)", "group": "Claude (agentlar)", "secret": True, "env": "ANTHROPIC_API_KEY"},
    {"key": "claude_model", "label": "Model (API rejimi)", "group": "Claude (agentlar)", "default": "claude-sonnet-5-5",
     "help": "Masalan: claude-sonnet-5-5 (tez) yoki claude-opus-5-5 (eng kuchli)"},
    {"key": "claude_max_tokens", "label": "Maks. javob uzunligi (token, API rejimi)", "group": "Claude (agentlar)", "default": "4096"},
    # OpenAI
    {"key": "openai_api_key", "label": "OpenAI API kaliti", "group": "OpenAI (sekretar)", "secret": True, "env": "OPENAI_API_KEY"},
    {"key": "openai_model", "label": "OpenAI modeli", "group": "OpenAI (sekretar)", "default": "gpt-4.1-mini"},
    # Instagram
    {"key": "ig_user_id", "label": "Instagram akkaunt ID (IG user id)", "group": "Instagram"},
    {"key": "ig_access_token", "label": "Instagram access token", "group": "Instagram", "secret": True},
    {"key": "ig_app_secret", "label": "Meta App Secret (webhook imzosi uchun)", "group": "Instagram", "secret": True},
    {"key": "ig_verify_token", "label": "Webhook verify token", "group": "Instagram", "default": "ai_agent_verify"},
    {"key": "ig_api_version", "label": "Graph API versiyasi", "group": "Instagram", "default": "v21.0"},
    # Telegram kanal
    {"key": "tg_channel_id", "label": "Kontent joylanadigan kanal (@kanal yoki -100...)", "group": "Telegram kanal",
     "help": "Bot kanalga admin qilib qo'shilgan bo'lishi kerak"},
    # Sekretar
    {"key": "secretary_prompt", "label": "Biznes haqida ma'lumot (sekretar shu asosida javob beradi)",
     "group": "Sekretar", "type": "textarea", "default": DEFAULT_SECRETARY_PROMPT},
    {"key": "sec_ig_dm", "label": "Instagram direct avto-javob", "group": "Sekretar", "type": "bool", "default": "1"},
    {"key": "sec_ig_comments", "label": "Instagram komment avto-javob", "group": "Sekretar", "type": "bool", "default": "1"},
    {"key": "sec_tg_groups", "label": "Telegram guruh avto-javob", "group": "Sekretar", "type": "bool", "default": "1"},
    {"key": "sec_tg_business", "label": "Telegram direct (Business) avto-javob", "group": "Sekretar", "type": "bool", "default": "1"},
    {"key": "sec_group_mode", "label": "Guruhda qachon javob beradi", "group": "Sekretar", "type": "select", "default": "mention",
     "options": [("mention", "Faqat botni belgilaganda / javob qaytarganda"), ("all", "Barcha xabarlarga")]},
]

FIELD_MAP = {f["key"]: f for f in FIELDS}
_cache: dict[str, str] = {}


async def load() -> None:
    rows = await db.fetchall("SELECT key, value FROM settings")
    _cache.clear()
    _cache.update({r["key"]: r["value"] for r in rows})


def get(key: str) -> str:
    value = _cache.get(key, "")
    if value != "":
        return value
    field = FIELD_MAP.get(key, {})
    if field.get("env"):
        env_val = os.getenv(field["env"], "")
        if env_val:
            return env_val
    return field.get("default", "")


def get_bool(key: str) -> bool:
    return get(key) in ("1", "true", "yes", "on")


async def set(key: str, value: str) -> None:  # noqa: A001
    await db.execute(
        "INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, value),
    )
    _cache[key] = value


def is_set(key: str) -> bool:
    return bool(get(key))
