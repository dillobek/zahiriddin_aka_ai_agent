"""Admin panel — ulanishlar (API kalitlar, bot tokeni) va foydalanuvchi ruxsatlari."""
import secrets
from itertools import groupby
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, Request
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.middleware.sessions import SessionMiddleware

from app import settings_store as settings
from app import users
from app.ai import claude_cli, claude_client, openai_client
from app.bot.manager import BotManager, check_token
from app.bot.setup import notify_access
from app.config import ADMIN_IDS, ADMIN_PANEL_PASSWORD, POSTS_MEDIA_DIR, PUBLIC_BASE_URL, SECRET_KEY
from app.integrations import instagram
from app.secretary.instagram_webhook import router as instagram_router
from app.publisher.service import fmt_local

templates = Jinja2Templates(directory=str(Path(__file__).parent / "templates"))


def _authed(request: Request) -> bool:
    return bool(request.session.get("auth"))


def _mask(value: str) -> str:
    return (value[:4] + "••••" + value[-4:]) if len(value) > 12 else ("••••" if value else "")


def _redirect(path: str, msg: str | None = None, ok: bool = True) -> RedirectResponse:
    if msg:
        path += ("&" if "?" in path else "?") + f"ok={int(ok)}&msg={quote(msg[:300])}"
    return RedirectResponse(path, status_code=303)


def create_app(manager: BotManager) -> FastAPI:
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(SessionMiddleware, secret_key=SECRET_KEY, max_age=7 * 24 * 3600)
    # Instagram media URL ni o'zi yuklab olishi uchun post media ochiq beriladi (fayl nomlari tasodifiy)
    app.mount("/media", StaticFiles(directory=str(POSTS_MEDIA_DIR)), name="media")
    app.include_router(instagram_router)

    def _ctx(request: Request, **extra) -> dict:
        return {
            "msg": request.query_params.get("msg"),
            "ok": request.query_params.get("ok") == "1",
            "bot_username": manager.username if manager.running else "",
            "bot_running": manager.running,
            "bot_error": manager.error,
            "pending_count": sum(1 for u in users.list_all() if u["status"] == "pending"),
            **extra,
        }

    # ---------- kirish ----------
    @app.get("/login")
    async def login_page(request: Request):
        return templates.TemplateResponse(request, "login.html", {"error": None,
                                                                  "no_password": not ADMIN_PANEL_PASSWORD})

    @app.post("/login")
    async def login(request: Request):
        form = await request.form()
        pwd = str(form.get("password", ""))
        if ADMIN_PANEL_PASSWORD and secrets.compare_digest(pwd, ADMIN_PANEL_PASSWORD):
            request.session["auth"] = True
            return RedirectResponse("/", status_code=303)
        return templates.TemplateResponse(request, "login.html", {"error": "Parol noto'g'ri",
                                                                  "no_password": not ADMIN_PANEL_PASSWORD},
                                          status_code=401)

    @app.get("/logout")
    async def logout(request: Request):
        request.session.clear()
        return RedirectResponse("/login", status_code=303)

    # ---------- ulanishlar ----------
    @app.get("/")
    async def index(request: Request):
        if not _authed(request):
            return RedirectResponse("/login", status_code=303)
        groups = []
        for group, fields in groupby(settings.FIELDS, key=lambda f: f["group"]):
            items = []
            for f in fields:
                value = settings.get(f["key"])
                items.append({**f, "value": "" if f.get("secret") else value,
                              "masked": _mask(value) if f.get("secret") else "",
                              "type": f.get("type", "password" if f.get("secret") else "text")})
            groups.append((group, items))
        return templates.TemplateResponse(request, "index.html", _ctx(
            request, page="settings", groups=groups,
            webhook_url=f"{PUBLIC_BASE_URL}/webhooks/instagram" if PUBLIC_BASE_URL else None,
            verify_token=settings.get("ig_verify_token"),
            claude_cli_found=bool(claude_cli.executable()),
            claude_install_hint=claude_cli.INSTALL_HINT,
        ))

    @app.post("/claude/login")
    async def claude_login(request: Request):
        if not _authed(request):
            return RedirectResponse("/login", status_code=303)
        ok, msg = await _save_and_apply(await request.form())
        if not ok:
            return _redirect("/", msg, ok=False)
        # «Claude bilan kirish» bosildimi — demak obuna (akkaunt) orqali ulanmoqchi
        if not claude_client.uses_subscription():
            await settings.set("claude_backend", "subscription")
        if settings.get("claude_oauth_token"):
            return _redirect("/", "Claude token saqlangan — login shart emas. «Tekshirish» ni bosing.")
        try:
            info = claude_cli.open_login()
        except Exception as e:
            return _redirect("/", f"Claude login: {e}", ok=False)
        return _redirect("/", f"{info} Keyin «Tekshirish» ni bosing.")

    async def _save_and_apply(form) -> tuple[bool, str]:
        error, token_changed = await _save_form(form)
        if error:
            return False, error
        if token_changed:
            await manager.restart()
            if manager.running:
                return True, f"Saqlandi. Bot yangi token bilan ishga tushdi: @{manager.username}"
            return False, f"Saqlandi, lekin bot ishga tushmadi: {manager.error}"
        return True, "Saqlandi"

    @app.post("/save")
    async def save(request: Request):
        if not _authed(request):
            return RedirectResponse("/login", status_code=303)
        ok, msg = await _save_and_apply(await request.form())
        return _redirect("/", msg, ok)

    @app.post("/bot/restart")
    async def bot_restart(request: Request):
        if not _authed(request):
            return RedirectResponse("/login", status_code=303)
        await manager.restart()
        if manager.running:
            return _redirect("/", f"Bot qayta ishga tushdi: @{manager.username}")
        return _redirect("/", f"Bot ishga tushmadi: {manager.error}", ok=False)

    @app.post("/test/{service}")
    async def test(service: str, request: Request):
        if not _authed(request):
            return RedirectResponse("/login", status_code=303)
        ok, msg = await _save_and_apply(await request.form())  # avval kiritilganlarni saqlaymiz
        if not ok:
            return _redirect("/", msg, ok=False)
        try:
            if service == "claude":
                info = await claude_client.ping()
            elif service == "openai":
                info = await openai_client.ping()
            elif service == "instagram":
                me = await instagram.get_me()
                info = f"@{me.get('username')} (id {me.get('user_id') or me.get('id')})"
            elif service == "bot":
                if not manager.running:
                    raise ValueError(manager.error or "Bot ishlamayapti")
                info = f"@{manager.username}"
            elif service == "telegram":
                bot = manager.bot
                if bot is None:
                    raise ValueError("Bot ishlamayapti — avval bot tokenini kiriting")
                channel = settings.get("tg_channel_id")
                if not channel:
                    raise ValueError("Kanal kiritilmagan")
                chat = await bot.get_chat(channel)
                member = await bot.get_chat_member(chat.id, (await bot.me()).id)
                info = f"{chat.title} — bot holati: {member.status}"
            else:
                raise ValueError("Noma'lum xizmat")
            return _redirect("/", f"{service}: ishlayapti ✓ {info}")
        except Exception as e:
            return _redirect("/", f"{service}: xato — {e}", ok=False)

    # ---------- foydalanuvchilar ----------
    @app.get("/users")
    async def users_page(request: Request):
        if not _authed(request):
            return RedirectResponse("/login", status_code=303)
        rows = [{**u, "created": fmt_local(u["created_at"])} for u in users.list_all()]
        return templates.TemplateResponse(request, "users.html", _ctx(
            request, page="users", rows=rows, owners=sorted(ADMIN_IDS),
            role_names=users.ROLE_NAMES, status_names=users.STATUS_NAMES,
        ))

    @app.post("/users/add")
    async def users_add(request: Request):
        if not _authed(request):
            return RedirectResponse("/login", status_code=303)
        form = await request.form()
        raw = str(form.get("tg_id", "")).strip()
        if not raw.lstrip("-").isdigit():
            return _redirect("/users", "Telegram ID faqat raqamlardan iborat bo'lishi kerak", ok=False)
        tg_id = int(raw)
        await users.grant(tg_id, str(form.get("role", "user")), str(form.get("note", "")).strip())
        await notify_access(manager.bot, tg_id, True)
        return _redirect("/users", f"{tg_id} ga ruxsat berildi")

    @app.post("/users/{tg_id}/{action}")
    async def users_action(tg_id: int, action: str, request: Request):
        if not _authed(request):
            return RedirectResponse("/login", status_code=303)
        form = await request.form()
        if action == "grant":
            await users.grant(tg_id, str(form.get("role", "user")))
            await notify_access(manager.bot, tg_id, True)
            msg = "Ruxsat berildi"
        elif action == "revoke":
            await users.revoke(tg_id)
            await notify_access(manager.bot, tg_id, False)
            msg = "Ruxsat olib qo'yildi"
        elif action == "role":
            await users.set_role(tg_id, str(form.get("role", "user")))
            msg = "Rol o'zgartirildi"
        elif action == "delete":
            await users.delete(tg_id)
            msg = "Ro'yxatdan o'chirildi"
        else:
            return _redirect("/users", "Noma'lum amal", ok=False)
        return _redirect("/users", f"{tg_id}: {msg}")

    return app


async def _save_form(form) -> tuple[str | None, bool]:
    """Formani saqlaydi. (xato matni yoki None, bot tokeni o'zgardimi) qaytaradi."""
    token_changed = False
    # Bot tokeni — saqlashdan oldin Telegram orqali tekshiramiz
    new_token = str(form.get("bot_token", "")).strip()
    if form.get("bot_token__clear"):
        token_changed = True
    elif new_token and new_token != settings.get("bot_token"):
        try:
            await check_token(new_token)
        except Exception as e:
            return f"Bot tokeni saqlanmadi: {e}", False
        token_changed = True

    for f in settings.FIELDS:
        key = f["key"]
        if f.get("type") == "bool":
            await settings.set(key, "1" if form.get(key) else "0")
            continue
        if key not in form:
            continue
        value = str(form.get(key, "")).strip()
        if f.get("secret"):
            if form.get(f"{key}__clear"):
                await settings.set(key, "")
            elif value:  # bo'sh qoldirilsa — eski qiymat saqlanadi
                await settings.set(key, value)
        else:
            await settings.set(key, value)
    return None, token_changed
