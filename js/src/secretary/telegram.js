// Telegram'da sekretar: guruhlar va Telegram Business (shaxsiy direct) avto-javoblari
import * as settings from "../settings.js";
import * as secretary from "./service.js";

const owners = new Map(); // business_connection_id -> akkaunt egasi ID

async function ownerId(api, connectionId) {
  if (!owners.has(connectionId)) {
    try {
      const conn = await api.getBusinessConnection(connectionId);
      owners.set(connectionId, conn.user.id);
    } catch (e) {
      console.error("Business connection olinmadi:", e.message);
      return null;
    }
  }
  return owners.get(connectionId);
}

const fullName = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ");

/** @param {import("grammy").Bot} bot */
export function register(bot) {
  bot.on("business_connection", (ctx) => {
    const conn = ctx.businessConnection;
    owners.set(conn.id, conn.user.id);
    console.log(`Telegram Business ulanishi: ${conn.user.id} (yoqilgan: ${conn.is_enabled})`);
  });

  bot.on("business_message:text", async (ctx) => {
    if (!settings.getBool("sec_tg_business")) return;
    const msg = ctx.businessMessage;
    const owner = await ownerId(ctx.api, msg.business_connection_id);
    if (!msg.from || msg.from.id === owner) return; // egasining o'zi yozgan xabar
    const answer = await secretary.reply("tg_business", String(msg.chat.id), msg.text, fullName(msg.from));
    if (answer) {
      await ctx.api.sendMessage(msg.chat.id, answer, { business_connection_id: msg.business_connection_id });
    }
  });

  bot.chatType(["group", "supergroup"]).on("message:text", async (ctx) => {
    if (!settings.getBool("sec_tg_groups") || !ctx.from || ctx.from.is_bot) return;
    const text = ctx.message.text;
    if (text.startsWith("/")) return;
    const me = ctx.me;
    const mention = `@${me.username}`;
    const mentioned = text.toLowerCase().includes(mention.toLowerCase());
    const repliedToBot = ctx.message.reply_to_message?.from?.id === me.id;
    if (settings.get("sec_group_mode") !== "all" && !(mentioned || repliedToBot)) return;
    const clean = text.replaceAll(mention, "").trim() || text;
    await ctx.replyWithChatAction("typing").catch(() => {});
    // Har bir mijoz uchun alohida kontekst: guruhdagi boshqa odamlarning suhbati aralashmaydi
    const answer = await secretary.reply("tg_group", `${ctx.chat.id}:${ctx.from.id}`, clean, fullName(ctx.from));
    if (answer) await ctx.reply(answer, { reply_parameters: { message_id: ctx.message.message_id } });
  });
}
