"""Claude Pro/Max obunasi orqali ishlash — rasmiy Claude Code CLI (headless rejim) yordamida.

Claude akkauntiga kirishning ikki yo'li bor:
  1. Token (server uchun): istalgan kompyuterda `claude setup-token` bajariladi, chiqqan token
     admin panelga kiritiladi. CLI uni CLAUDE_CODE_OAUTH_TOKEN orqali oladi.
  2. «Claude bilan kirish» (dastur shu kompyuterda ishlasa): `claude auth login` brauzerda
     claude.ai kirish sahifasini ochadi.
Shundan keyin CLI obuna limitlaridan foydalanadi, API kalit kerak emas.
"""
import asyncio
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from app import settings_store as settings
from app.ai import ConfigError
from app.config import DATA_DIR

WORKSPACE = DATA_DIR / "claude_workspace"  # CLI loyiha fayllarini ko'rmasligi uchun bo'sh papka
WORKSPACE.mkdir(parents=True, exist_ok=True)
TIMEOUT = 300
_semaphore = asyncio.Semaphore(2)  # obuna limitlarini tejash uchun bir vaqtda 2 tadan ko'p emas

INSTALL_HINT = ("PowerShell'da: irm https://claude.ai/install.ps1 | iex" if sys.platform == "win32"
                else "terminalda: curl -fsSL https://claude.ai/install.sh | bash")
LOGIN_HINT = ("Claude akkauntiga kirilmagan. Admin panelga «Claude token» ni kiriting "
              "(istalgan kompyuterda `claude setup-token` buyrug'i beradi) yoki «Claude bilan kirish» ni bosing.")


def has_display() -> bool:
    """Login sahifasini ochish uchun shu kompyuterda brauzer bormi (Linux serverlarda odatda yo'q)."""
    if sys.platform in ("win32", "darwin"):
        return True
    return bool(os.getenv("DISPLAY") or os.getenv("WAYLAND_DISPLAY"))


def executable() -> str | None:
    custom = os.getenv("CLAUDE_CLI_PATH", "")
    if custom and os.path.exists(custom):
        return custom
    # Rasmiy o'rnatuvchi joyi (PATH hali yangilanmagan bo'lishi mumkin)
    for c in (Path.home() / ".local" / "bin" / "claude.exe", Path.home() / ".local" / "bin" / "claude"):
        if c.is_file():
            return str(c)
    found = shutil.which("claude")
    if found and _npm_shim_ok(Path(found)):
        return found
    return _desktop_bundled()


def _version_key(path: Path) -> tuple:
    # .../claude-code/<versiya>/<hash>/claude.exe
    return tuple(int(p) if p.isdigit() else 0 for p in path.parent.parent.name.split("."))


def _desktop_bundled() -> str | None:
    """Claude desktop ilovasi ichidagi Claude Code (alohida o'rnatilmagan bo'lsa).

    Yo'l ilova yangilanganda o'zgaradi, shuning uchun har safar eng yangi versiya qidiriladi.
    """
    local = os.getenv("LOCALAPPDATA")
    if not local:
        return None
    candidates = list(Path(local, "Claude-Data").glob("*/claude-code/*/*/claude.exe"))
    candidates = [c for c in candidates if c.is_file()]
    return str(max(candidates, key=_version_key)) if candidates else None


def _npm_shim_ok(path: Path) -> bool:
    """npm o'rnatishi muvaffaqiyatsiz bo'lsa, ishlamaydigan claude.cmd qoladi — uni hisobga olmaymiz."""
    if path.suffix.lower() not in (".cmd", ".ps1", "") or "npm" not in str(path).lower():
        return True
    return (path.parent / "node_modules" / "@anthropic-ai" / "claude-code" / "bin" / "claude.exe").is_file()


def _env() -> dict:
    env = os.environ.copy()
    # API kalit bo'lsa CLI uni ishlatib yuboradi — obuna orqali ishlashi uchun olib tashlaymiz
    env.pop("ANTHROPIC_API_KEY", None)
    env.pop("ANTHROPIC_AUTH_TOKEN", None)
    token = settings.get("claude_oauth_token")
    if token:
        env["CLAUDE_CODE_OAUTH_TOKEN"] = token
    return env


def _build_prompt(system: str, messages: list[dict]) -> str:
    parts = [f"<instructions>\n{system}\n</instructions>\n"]
    if len(messages) > 1:
        parts.append("<conversation_history>")
        for m in messages[:-1]:
            tag = "user" if m["role"] == "user" else "assistant"
            parts.append(f"<{tag}>\n{m['content']}\n</{tag}>")
        parts.append("</conversation_history>\n")
    parts.append(f"<current_message>\n{messages[-1]['content']}\n</current_message>\n")
    parts.append("Yuqoridagi ko'rsatmalarga amal qilib, current_message ga javob ber. "
                 "Faqat javob matnini yoz, fayl yaratma va hech qanday vositadan foydalanma.")
    return "\n".join(parts)


async def ask(system: str, messages: list[dict]) -> str:
    exe = executable()
    if not exe:
        raise ConfigError(f"Claude Code o'rnatilmagan. O'rnating: {INSTALL_HINT}, "
                          "so'ng admin panelda Claude token kiriting yoki «Claude bilan kirish» ni bosing.")
    args = [exe, "-p", "--output-format", "json", "--max-turns", "1"]
    model = settings.get("claude_cli_model")
    if model:
        args += ["--model", model]
    prompt = _build_prompt(system, messages)

    async with _semaphore:
        proc = await asyncio.create_subprocess_exec(
            *args, cwd=str(WORKSPACE), env=_env(),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
        try:
            out, err = await asyncio.wait_for(proc.communicate(prompt.encode("utf-8")), TIMEOUT)
        except asyncio.TimeoutError:
            proc.kill()
            raise RuntimeError("Claude javob berishi juda uzoq davom etdi")

    text = out.decode("utf-8", errors="ignore").strip()
    try:
        data = json.loads(text[text.find("{"):]) if "{" in text else {}
    except ValueError:
        data = {}
    if not data:
        detail = (err.decode("utf-8", errors="ignore") or text)[-400:]
        low = detail.lower()
        if "login" in low or "auth" in low:
            raise ConfigError(LOGIN_HINT)
        raise RuntimeError(f"Claude Code javobi tushunarsiz: {detail}")
    result = str(data.get("result", "")).strip()
    if data.get("is_error") or data.get("subtype") not in (None, "success"):
        low = result.lower()
        if "login" in low or "auth" in low or "api key" in low or "token" in low:
            raise ConfigError(LOGIN_HINT)
        if "limit" in low:
            raise RuntimeError(f"Obuna limiti tugadi: {result}")
        raise RuntimeError(f"Claude Code xatosi: {result or data.get('subtype')}")
    return result


def open_login() -> str:
    """Server kompyuterida login oynasini ochadi (brauzerda claude.ai kirish sahifasi chiqadi)."""
    exe = executable()
    if not exe:
        raise ConfigError(f"Claude Code o'rnatilmagan. Buyruq: {INSTALL_HINT}")
    if not has_display():
        raise ConfigError("Bu server ekransiz — brauzer ochib bo'lmaydi. O'zingizning kompyuteringizda "
                          "`claude setup-token` buyrug'ini bajaring va chiqqan tokenni «Claude token» "
                          "maydoniga kiritib saqlang.")
    if sys.platform == "win32":
        # .cmd fayl ham ishlashi uchun cmd /k orqali; oyna ochiq qoladi — natijani ko'rish mumkin
        subprocess.Popen(["cmd", "/k", exe, "auth", "login"], cwd=str(WORKSPACE), env=_env(),
                         creationflags=subprocess.CREATE_NEW_CONSOLE)
        return "Yangi oynada login boshlandi — brauzerda Claude akkauntingiz bilan kiring."
    subprocess.Popen([exe, "auth", "login"], cwd=str(WORKSPACE), env=_env(),
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return "Login boshlandi — server kompyuterida brauzer ochiladi."
