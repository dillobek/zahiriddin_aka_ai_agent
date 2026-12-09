// Sekretarni bot orqali boshqarish (faqat adminlar): yoqish/o'chirish, biznes ma'lumoti, sinov
import { InlineKeyboard } from "grammy";

import * as secretary from "../../secretary/service.js";
import * as settings from "../../settings.js";
import { splitText } from "../../utils.js";
import { BTN, inState, withChatAction } from "../common.js";

const TOGGLES = [
  ["sec_ig_dm", "Instagram direct"],
  ["sec_ig_comments", "Instagram komment"],
  ["sec_tg_business", "Telegram direct"],
  ["sec_tg_groups", "Telegram guruh"],
];

function panelKb() {
  const kb = new InlineKeyboard();
  for (const [key, name] of TOGGLES) kb.text(`${settings.getBool(key) ? "🟢" : "🔴"} ${name}`, `sec:toggle:${key}`).row();
  const mode = settings.get("sec_group_mode") === "all" ? "hammasiga" : "faqat belgilansa";
  return kb
    .text(`👥 Guruhda: ${mode}`, "sec:mode").row()
    .text("✏️ Biznes ma'lumoti", "sec:prompt").text("👁 Ko'rish", "sec:show").row()
    .text("🧪 Sinab ko'rish", "sec:test");
}

function panelText() {
  const stats = secretary.statsToday();
  const total = Object.values(stats).reduce((a, b) => a + b, 0);
  const lines = ["🤖 Sekretar (OpenAI)", ""];
  if (!settings.isSet("openai_api_key")) lines.push("⚠️ OpenAI kaliti ulanmagan — paneldan kiriting.\n");
  lines.push(`📊 Bugun javoblar: ${total}`);
  for (const [p, n] of Object.entries(stats)) lines.push(`   • ${secretary.PLATFORM_NAMES[p] || p}: ${n}`);
  lines.push("\nTugmani bosib yoqing/o'chiring:");
  return lines.join("\n");
}

/** @param {import("grammy").Composer} c — faqat adminlar */
export function register(c) {
  c.hears(BTN.secretary, async (ctx) => {
    ctx.fsm.clear({ clips: ctx.fsm.data.clips });
    await ctx.reply(panelText(), { reply_markup: panelKb() });
  });

  c.callbackQuery(/^sec:toggle:(\w+)$/, async (ctx) => {
    const key = ctx.match[1];
    if (!TOGGLES.some(([k]) => k === key)) return ctx.answerCallbackQuery();
    settings.set(key, settings.getBool(key) ? "0" : "1");
    await ctx.editMessageReplyMarkup({ reply_markup: panelKb() });
    await ctx.answerCallbackQuery({ text: "Saqlandi" });
  });

  c.callbackQuery("sec:mode", async (ctx) => {
    settings.set("sec_group_mode", settings.get("sec_group_mode") === "all" ? "mention" : "all");
    await ctx.editMessageReplyMarkup({ reply_markup: panelKb() });
    await ctx.answerCallbackQuery({ text: "Saqlandi" });
  });

  c.callbackQuery("sec:show", async (ctx) => {
    await ctx.answerCallbackQuery();
    for (const chunk of splitText(`📄 Joriy biznes ma'lumoti:\n\n${settings.get("secretary_prompt")}`)) await ctx.reply(chunk);
  });

  c.callbackQuery("sec:prompt", async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.fsm.set("sec_prompt");
    await ctx.reply(
      "Biznes haqida to'liq ma'lumotni yuboring: xizmatlar, narxlar, manzil, ish vaqti, aloqa, " +
        "ko'p beriladigan savollar va javoblari.\nBekor qilish: /cancel",
    );
  });

  c.filter(inState("sec_prompt")).on("message:text", async (ctx) => {
    settings.set("secretary_prompt", ctx.message.text);
    ctx.fsm.clear({ clips: ctx.fsm.data.clips });
    await ctx.reply("✅ Biznes ma'lumoti saqlandi. Sekretar endi shu asosida javob beradi.");
  });

  c.callbackQuery("sec:test", async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.fsm.set("sec_test");
    await ctx.reply("🧪 Sinov rejimi: mijoz o'rnida yozing, sekretar javob beradi.\nChiqish: 🏠 Menyu yoki /cancel");
  });

  c.filter(inState("sec_test")).on("message:text", async (ctx) => {
    const answer = await withChatAction(ctx, "typing", () =>
      secretary.reply("test", String(ctx.from.id), ctx.message.text, ctx.from.first_name),
    );
    await ctx.reply(answer || "⚠️ Javob olinmadi (OpenAI kaliti va modelini tekshiring).");
  });
}
