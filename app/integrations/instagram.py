"""Instagram Graph API (Instagram Login API, graph.instagram.com)."""
import asyncio

import httpx

from app import settings_store as settings
from app.ai import ConfigError

BASE = "https://graph.instagram.com"


class InstagramError(Exception):
    pass


def _cfg() -> tuple[str, str, str]:
    token = settings.get("ig_access_token")
    uid = settings.get("ig_user_id")
    if not token or not uid:
        raise ConfigError("Instagram ulanmagan (IG user id va access token kerak).")
    return token, uid, settings.get("ig_api_version") or "v21.0"


async def _request(method: str, path: str, params: dict | None = None, json: dict | None = None) -> dict:
    token, _, ver = _cfg()
    params = dict(params or {})
    params["access_token"] = token
    async with httpx.AsyncClient(timeout=60) as client:
        resp = await client.request(method, f"{BASE}/{ver}/{path.lstrip('/')}", params=params, json=json)
    try:
        data = resp.json()
    except ValueError:
        data = {"raw": resp.text}
    if resp.status_code >= 400 or "error" in data:
        msg = data.get("error", {}).get("message") if isinstance(data.get("error"), dict) else resp.text
        raise InstagramError(f"Instagram API xatosi ({resp.status_code}): {msg}")
    return data


async def get_me() -> dict:
    return await _request("GET", "me", params={"fields": "user_id,username"})


async def send_dm(recipient_id: str, text: str) -> dict:
    _, uid, _ = _cfg()
    return await _request("POST", f"{uid}/messages",
                          json={"recipient": {"id": recipient_id}, "message": {"text": text[:1000]}})


async def reply_comment(comment_id: str, text: str) -> dict:
    return await _request("POST", f"{comment_id}/replies", params={"message": text[:2000]})


async def publish(media_url: str, caption: str, media_type: str) -> str:
    """Rasm yoki Reels joylaydi. media_url — ommaviy (internetdan ochiladigan) URL bo'lishi shart."""
    _, uid, _ = _cfg()
    payload = {"caption": caption[:2200]}
    if media_type == "video":
        payload.update({"media_type": "REELS", "video_url": media_url})
    else:
        payload["image_url"] = media_url
    container = await _request("POST", f"{uid}/media", json=payload)
    creation_id = container["id"]

    # Konteyner tayyor bo'lishini kutamiz (video uchun bir necha daqiqa olishi mumkin)
    for _ in range(60):
        status = await _request("GET", creation_id, params={"fields": "status_code"})
        code = status.get("status_code")
        if code in (None, "FINISHED"):
            break
        if code in ("ERROR", "EXPIRED"):
            raise InstagramError(f"Instagram media qayta ishlanmadi: {code}")
        await asyncio.sleep(10)
    else:
        raise InstagramError("Instagram media tayyorlanishi juda uzoq davom etdi")

    result = await _request("POST", f"{uid}/media_publish", json={"creation_id": creation_id})
    return result.get("id", "")
