import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _ids(value: str) -> set[int]:
    return {int(x) for x in value.replace(" ", "").split(",") if x.strip().lstrip("-").isdigit()}


BOT_TOKEN = os.getenv("BOT_TOKEN", "")
ADMIN_IDS = _ids(os.getenv("ADMIN_IDS", ""))

ADMIN_PANEL_PASSWORD = os.getenv("ADMIN_PANEL_PASSWORD", "")
SECRET_KEY = os.getenv("SECRET_KEY", "dev-secret-change-me")
HOST = os.getenv("HOST", "0.0.0.0")
PORT = int(os.getenv("PORT", "8000"))
PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", "").rstrip("/")
TIMEZONE = os.getenv("TIMEZONE", "Asia/Tashkent")

FFMPEG_PATH = os.getenv("FFMPEG_PATH", "") or "ffmpeg"
FFPROBE_PATH = os.getenv("FFPROBE_PATH", "") or "ffprobe"

DATA_DIR = BASE_DIR / "data"
DB_PATH = DATA_DIR / "app.db"
UPLOADS_DIR = DATA_DIR / "uploads"
POSTS_MEDIA_DIR = UPLOADS_DIR / "posts"
MONTAGE_DIR = UPLOADS_DIR / "montage"

for _d in (DATA_DIR, UPLOADS_DIR, POSTS_MEDIA_DIR, MONTAGE_DIR):
    _d.mkdir(parents=True, exist_ok=True)


def admin_panel_url() -> str:
    if PUBLIC_BASE_URL:
        return PUBLIC_BASE_URL
    host = "localhost" if HOST in ("0.0.0.0", "::") else HOST
    return f"http://{host}:{PORT}"
