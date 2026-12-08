"""Telegram botni ishga tushirish / to'xtatish / token almashganda qayta ishga tushirish."""
import asyncio
import logging

from aiogram import Bot, Dispatcher
from aiogram.exceptions import TelegramUnauthorizedError

from app import settings_store as settings

log = logging.getLogger(__name__)


async def check_token(token: str) -> str:
    """Tokenni tekshiradi, bot @username ini qaytaradi. Noto'g'ri bo'lsa ValueError."""
    if ":" not in token:
        raise ValueError("Token formati noto'g'ri")
    bot = Bot(token)
    try:
        me = await bot.get_me()
        return me.username or ""
    except TelegramUnauthorizedError:
        raise ValueError("Telegram tokenni qabul qilmadi (noto'g'ri yoki bekor qilingan)")
    finally:
        await bot.session.close()


class BotManager:
    def __init__(self, dp: Dispatcher):
        self.dp = dp
        self.bot: Bot | None = None
        self.username: str = ""
        self.error: str = ""
        self._task: asyncio.Task | None = None
        self._lock = asyncio.Lock()

    @property
    def running(self) -> bool:
        return self._task is not None and not self._task.done()

    async def start(self) -> None:
        async with self._lock:
            await self._start()

    async def restart(self) -> None:
        async with self._lock:
            await self._stop()
            await self._start()

    async def stop(self) -> None:
        async with self._lock:
            await self._stop()

    async def _start(self) -> None:
        token = settings.get("bot_token")
        if not token:
            self.error = "Bot tokeni kiritilmagan"
            log.warning("Bot tokeni yo'q — admin panelda kiriting")
            return
        bot = Bot(token)
        try:
            me = await bot.get_me()
        except Exception as e:
            await bot.session.close()
            self.error = f"Bot ishga tushmadi: {e}"
            log.error(self.error)
            return
        self.bot, self.username, self.error = bot, me.username or "", ""
        self._task = asyncio.create_task(
            self.dp.start_polling(bot, allowed_updates=self.dp.resolve_used_update_types(), handle_signals=False),
            name="bot-polling",
        )
        log.info("Bot ishga tushdi: @%s", self.username)

    async def _stop(self) -> None:
        if self.running:
            try:
                await self.dp.stop_polling()
            except RuntimeError:
                pass
            try:
                await asyncio.wait_for(self._task, timeout=15)
            except (asyncio.TimeoutError, asyncio.CancelledError, Exception):
                self._task.cancel()
        if self.bot is not None:
            try:
                await self.bot.session.close()
            except Exception:
                pass
        self.bot, self._task = None, None
