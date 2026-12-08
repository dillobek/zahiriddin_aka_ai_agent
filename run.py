"""Bitta jarayonda: Telegram bot + admin panel/webhooklar + kontent joylovchi."""
import asyncio
import logging

import uvicorn

from app import db, users
from app import settings_store as settings
from app.admin.web import create_app
from app.bot.manager import BotManager
from app.bot.setup import create_dispatcher
from app.config import HOST, PORT, admin_panel_url
from app.publisher.service import scheduler_loop

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("run")


async def main() -> None:
    await db.init_db()
    await settings.load()
    await users.load()

    manager = BotManager(create_dispatcher())
    await manager.start()  # token bo'lmasa ham admin panel ishlayveradi

    server = uvicorn.Server(uvicorn.Config(create_app(manager), host=HOST, port=PORT, log_level="warning"))
    log.info("Admin panel: %s", admin_panel_url())

    tasks = [
        asyncio.create_task(server.serve(), name="web"),
        asyncio.create_task(scheduler_loop(manager), name="publisher"),
    ]
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in done:
            if not t.cancelled() and t.exception():
                log.error("%s to'xtadi: %r", t.get_name(), t.exception())
    finally:
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await manager.stop()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
