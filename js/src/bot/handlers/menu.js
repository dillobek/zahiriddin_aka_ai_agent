// /start, asosiy menyu, agent tanlash, holat
import { ffmpegAvailable } from "../../agents/montage.js";
import { AGENTS, BUTTON_TO_AGENT } from "../../agents/registry.js";
import * as claude from "../../ai/claude.js";
import * as claudeCli from "../../ai/claudeCli.js";
import { adminPanelUrl, PUBLIC_BASE_URL } from "../../config.js";
import * as settings from "../../settings.js";
import * as users from "../../users.js";
import { agentMenu, BTN, mainMenu } from "../common.js";

const WELCOME = [
  "👋 AI agentlar jamoasi.",
  "",
  "💡 Maslahatchi — strategiya va g'oyalar",
  "🎬 Ssenarist — video ssenariylar",
  "✍️ Yozuvchi — post va matnlar",
  "🎞 Montajchi — montaj rejasi va avto-montaj",
  "🤖 Sekretar — Instagram/Telegram avto-javoblar",
  "📤 Kontent joylash — postlarni rejalashtirish",
  "",
  "Algoritm: Maslahatchi → Ssenarist → Yozuvchi/Montajchi → Kontent joylash. " +
    "Har javob ostidagi tugmalar bilan natijani keyingi agentga uzatishingiz mumkin.",
].join("\n");

const mark = (ok) => (ok ? "✅" : "❌");

/** @param {import("grammy").Composer} c — faqat ruxsati bor foydalanuvchilar, shaxsiy chat */
export function register(c) {
  const start = async (ctx) => {
    ctx.fsm.clear({ clips: ctx.fsm.data.clips });
    await ctx.reply(WELCOME, { reply_markup: mainMenu(users.isAdmin(ctx.from.id)) });
  };
  c.command(["start", "menu", "cancel"], start);
  c.hears(BTN.menu, start);

  c.hears(Object.keys(BUTTON_TO_AGENT), async (ctx) => {
    const agent = AGENTS[BUTTON_TO_AGENT[ctx.message.text]];
    ctx.fsm.clear({ clips: ctx.fsm.data.clips || [] });
    ctx.fsm.set("agent_chat", { agent: agent.key });
    await ctx.reply(`${agent.emoji} ${agent.title} rejimi.\n\n${agent.intro}`, { reply_markup: agentMenu(agent.key) });
  });

  const status = async (ctx) => {
    const s = settings;
    const lines = [
      "⚙️ Ulanishlar holati\n",
      claude.usesSubscription()
        ? `${mark(Boolean(claudeCli.executable()))} Claude — akkaunt (Claude Code), model: ${s.get("claude_cli_model")}`
        : `${mark(s.isSet("anthropic_api_key"))} Claude — API, model: ${s.get("claude_model")}`,
      `${mark(s.isSet("openai_api_key"))} OpenAI (sekretar) — model: ${s.get("openai_model")}`,
      `${mark(s.isSet("ig_user_id") && s.isSet("ig_access_token"))} Instagram`,
      `${mark(s.isSet("tg_channel_id"))} Telegram kanal: ${s.get("tg_channel_id") || "—"}`,
      `${mark(Boolean(PUBLIC_BASE_URL))} PUBLIC_BASE_URL (Instagram uchun)`,
      `${mark(ffmpegAvailable())} ffmpeg (avto-montaj)`,
    ];
    if (users.isAdmin(ctx.from.id)) lines.push(`\n🖥 Boshqaruv paneli: ${adminPanelUrl()}`);
    await ctx.reply(lines.join("\n"));
  };
  c.hears(BTN.status, status);
  c.command("status", status);
}
