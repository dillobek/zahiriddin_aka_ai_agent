// Bot handlerlarini ulash. Tartib muhim: menyu tugmalari har qanday holatda ishlashi uchun birinchi.
import { InlineKeyboard } from "grammy";

import * as db from "../db.js";
import * as secretaryTelegram from "../secretary/telegram.js";
import * as users from "../users.js";
import { fsmMiddleware, isAdmin, isAllowed } from "./common.js";
import * as agents from "./handlers/agents.js";
import * as menu from "./handlers/menu.js";
import * as publisher from "./handlers/publisher.js";
import * as secretaryAdmin from "./handlers/secretaryAdmin.js";
import * as video from "./handlers/video.js";

const fullName = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ");

export async function notifyAccess(api, tgId, granted) {
  if (!api) return;
  const text = granted
    ? "✅ Sizga botdan foydalanish ruxsati berildi. /start bosing."
    : "⛔ Botdan foydalanish ruxsatingiz olib qo'yildi.";
  await api.sendMessage(tgId, text).catch(() => {});
}

const requestKb = (id) =>
  new InlineKeyboard().text("✅ Ruxsat berish", `acc:grant:${id}`).text("🚫 Rad etish", `acc:revoke:${id}`);

/** @param {import("grammy").Bot} bot */
export function setupBot(bot) {
  bot.use(fsmMiddleware);

  // Ruxsat so'rovlarini botdan tasdiqlash (adminlar)
  bot.filter(isAdmin).callbackQuery(/^acc:(grant|revoke):(-?\d+)$/, async (ctx) => {
    const [, action, raw] = ctx.match;
    const id = Number(raw);
    let result;
    if (action === "grant") {
      users.grant(id, "user");
      await notifyAccess(ctx.api, id, true);
      result = "✅ Ruxsat berildi";
    } else {
      users.revoke(id);
      result = "🚫 Rad etildi";
    }
    db.logEvent("user", `${id}: ${result} (${fullName(ctx.from)}, bot orqali)`);
    await ctx.answerCallbackQuery({ text: result });
    await ctx.editMessageText(`${ctx.callbackQuery.message?.text ?? ""}\n\n${result} (${fullName(ctx.from)})`).catch(() => {});
  });

  const priv = bot.chatType("private");
  const allowed = priv.filter(isAllowed);
  menu.register(allowed);
  secretaryAdmin.register(allowed.filter(isAdmin));
  publisher.register(allowed);
  video.register(allowed); // agentlarning umumiy matn handleridan oldin
  agents.register(allowed);

  secretaryTelegram.register(bot);

  // Qolgan shaxsiy xabarlar: ruxsatsizlar uchun so'rov
  priv.on("message", async (ctx) => {
    const user = ctx.from;
    if (users.isAllowed(user.id)) return ctx.reply("Menyudan bo'limni tanlang yoki /start bosing.");
    if (users.get(user.id)?.status === "blocked") return ctx.reply("⛔ Sizda bu botdan foydalanish ruxsati yo'q.");
    const isNew = users.requestAccess(user.id, fullName(user), user.username || "");
    await ctx.reply(
      `🔒 Bu bot yopiq. Ruxsat so'rovingiz adminga yuborildi.\nSizning Telegram ID: ${user.id}\nRuxsat berilganda sizga xabar keladi.`,
    );
    if (isNew) {
      db.logEvent("user", `Yangi ruxsat so'rovi: ${fullName(user)} (${user.id})`);
      const text = `🔔 Yangi ruxsat so'rovi:\n${fullName(user)}${user.username ? ` (@${user.username})` : ""}\nID: ${user.id}`;
      for (const adminId of users.adminIds()) {
        await ctx.api.sendMessage(adminId, text, { reply_markup: requestKb(user.id) }).catch(() => {});
      }
    }
  });

  bot.catch((err) => {
    console.error("Bot xatosi:", err.error);
    err.ctx?.reply?.("❌ Kutilmagan xato yuz berdi. Qayta urinib ko'ring.").catch(() => {});
  });
}
