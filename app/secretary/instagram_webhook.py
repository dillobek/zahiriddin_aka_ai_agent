"""Instagram webhook: direct xabarlar va kommentlarga sekretar javobi."""
import hashlib
import hmac
import json
import logging
from collections import deque

from fastapi import APIRouter, BackgroundTasks, Request
from fastapi.responses import PlainTextResponse

from app import settings_store as settings
from app.integrations import instagram
from app.secretary import service

log = logging.getLogger(__name__)
router = APIRouter()

_seen: deque[str] = deque(maxlen=2000)  # Meta bir xil hodisani qayta yuborishi mumkin


def _already_seen(event_id: str) -> bool:
    if not event_id:
        return False
    if event_id in _seen:
        return True
    _seen.append(event_id)
    return False


@router.get("/webhooks/instagram")
async def verify(request: Request):
    p = request.query_params
    if p.get("hub.mode") == "subscribe" and p.get("hub.verify_token") == settings.get("ig_verify_token"):
        return PlainTextResponse(p.get("hub.challenge", ""))
    return PlainTextResponse("forbidden", status_code=403)


@router.post("/webhooks/instagram")
async def receive(request: Request, background: BackgroundTasks):
    body = await request.body()
    secret = settings.get("ig_app_secret")
    if not secret:
        # Imzosiz so'rovlarni qabul qilsak, istalgan odam soxta hodisa yuborib javob yozdira oladi
        log.warning("Instagram webhook rad etildi: admin panelda Meta App Secret kiritilmagan")
        return PlainTextResponse("app secret not configured", status_code=403)
    expected = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, request.headers.get("X-Hub-Signature-256", "")):
        return PlainTextResponse("bad signature", status_code=403)
    try:
        data = json.loads(body)
    except ValueError:
        return PlainTextResponse("bad json", status_code=400)
    background.add_task(handle_event, data)
    return PlainTextResponse("ok")


async def handle_event(data: dict) -> None:
    own_id = settings.get("ig_user_id")
    for entry in data.get("entry", []):
        account_id = str(entry.get("id", ""))
        my_ids = {own_id, account_id} - {""}

        # --- Direct xabarlar ---
        for ev in entry.get("messaging", []):
            msg = ev.get("message") or {}
            sender = str((ev.get("sender") or {}).get("id", ""))
            if msg.get("is_echo") or not msg.get("text") or sender in my_ids:
                continue
            if _already_seen(msg.get("mid", "")):
                continue
            if not settings.get_bool("sec_ig_dm"):
                continue
            try:
                answer = await service.reply("ig_dm", sender, msg["text"])
                if answer:
                    await instagram.send_dm(sender, answer)
            except Exception:
                log.exception("Instagram DM javobida xato")

        # --- Kommentlar ---
        for change in entry.get("changes", []):
            if change.get("field") not in ("comments", "live_comments"):
                continue
            val = change.get("value") or {}
            author = val.get("from") or {}
            comment_id = str(val.get("id", ""))
            if not comment_id or not val.get("text") or str(author.get("id", "")) in my_ids:
                continue
            if val.get("parent_id"):  # boshqa kommentga javoblarni o'tkazib yuboramiz
                continue
            if _already_seen(comment_id):
                continue
            if not settings.get_bool("sec_ig_comments"):
                continue
            try:
                answer = await service.reply("ig_comment", comment_id, val["text"], author.get("username"))
                if answer:
                    await instagram.reply_comment(comment_id, answer)
            except Exception:
                log.exception("Instagram komment javobida xato")
