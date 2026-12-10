// Bitta jarayonda: Telegram bot + boshqaruv paneli/webhooklar + kontent joylovchi
import { adminPanelUrl, ADMIN_PANEL_PASSWORD, HOST, PORT } from "./config.js";
import * as db from "./db.js";
import { BotManager } from "./bot/manager.js";
import { startScheduler } from "./publisher/service.js";
import * as settings from "./settings.js";
import * as userbot from "./userbot/index.js";
import * as users from "./users.js";
import { createApp } from "./web/app.js";

db.initDb();
settings.load();
users.load();

const manager = new BotManager();
await manager.start(); // token bo'lmasa ham panel ishlayveradi

const app = createApp(manager);
const server = app.listen(PORT, HOST, () => {
  console.log(`Boshqaruv paneli: ${adminPanelUrl()}`);
  if (!ADMIN_PANEL_PASSWORD) console.warn("DIQQAT: .env da ADMIN_PANEL_PASSWORD yo'q — panelga kirib bo'lmaydi");
});
const stopScheduler = startScheduler(manager);
userbot.restart().catch((e) => console.error("Telegram akkaunt:", e.message)); // sessiya bo'lsa ulanadi

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} — to'xtatilmoqda...`);
  stopScheduler();
  server.close();
  await manager.stop();
  await userbot.shutdown().catch(() => {});
  db.closeDb();
  process.exit(0);
}
process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("unhandledRejection", (e) => console.error("Ushlanmagan xato:", e));
