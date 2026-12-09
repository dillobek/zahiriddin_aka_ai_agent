// Claude agentlari bilan suhbat, agentlar orasida uzatish va avto-montaj
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { InputFile } from "grammy";

import * as montage from "../../agents/montage.js";
import { HANDOFF_PROMPTS } from "../../agents/prompts.js";
import { AGENTS } from "../../agents/registry.js";
import { ConfigError } from "../../ai/errors.js";
import { MONTAGE_DIR } from "../../config.js";
import { splitText } from "../../utils.js";
import {
  agentMenu, BTN, downloadFile, handoffKeyboard, inState, MAX_TG_DOWNLOAD, MAX_TG_UPLOAD, withChatAction,
} from "../common.js";
import { startPostFlow } from "./publisher.js";

export async function runAgent(ctx, agentKey, text) {
  const agent = AGENTS[agentKey];
  let answer;
  try {
    answer = await withChatAction(ctx, "typing", () => agent.chat(ctx.from.id, text));
  } catch (e) {
    if (e instanceof ConfigError) return ctx.reply(`⚠️ ${e.message}`);
    console.error("Agent xatosi:", e);
    return ctx.reply(`❌ ${agent.title} xatosi: ${e.message}`);
  }
  const chunks = splitText(answer);
  for (const chunk of chunks.slice(0, -1)) await ctx.reply(chunk);
  await ctx.reply(chunks.at(-1), { reply_markup: handoffKeyboard(agentKey) });
}

function userDir(userId) {
  const dir = path.join(MONTAGE_DIR, String(userId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function register(c) {
  const chatting = c.filter(inState("agent_chat"));

  chatting.hears(BTN.reset, async (ctx) => {
    AGENTS[ctx.fsm.data.agent].reset(ctx.from.id);
    await ctx.reply("♻️ Suhbat tarixi tozalandi. Yangi mavzuni yozing.");
  });

  c.callbackQuery(/^handoff:(\w+):(\w+)$/, async (ctx) => {
    const [, target, source] = ctx.match;
    await ctx.answerCallbackQuery();
    const last = AGENTS[source]?.lastAnswer(ctx.from.id);
    if (!last) return ctx.reply("Uzatish uchun javob topilmadi.");
    if (target === "publish") return startPostFlow(ctx, last);
    const agent = AGENTS[target];
    if (!agent) return;
    ctx.fsm.set("agent_chat", { agent: target });
    await ctx.reply(`${agent.emoji} ${agent.title}ga uzatildi...`, { reply_markup: agentMenu(target) });
    await runAgent(ctx, target, HANDOFF_PROMPTS[target](last));
  });

  // ---------- montaj ----------
  chatting.on(["message:video", "message:video_note", "message:document"], async (ctx) => {
    const msg = ctx.message;
    const media = msg.video || msg.video_note || msg.document;
    if (msg.document && !String(msg.document.mime_type || "").startsWith("video/")) {
      return ctx.reply("Faqat video fayllar qabul qilinadi.");
    }
    if (ctx.fsm.data.agent !== "editor") return ctx.reply("Videolarni 🎞 Montajchi rejimida yuboring.");
    if (media.file_size && media.file_size > MAX_TG_DOWNLOAD) {
      return ctx.reply("⚠️ Fayl 20 MB dan katta — Telegram bot API uni yuklab ololmaydi. Siqib yuboring.");
    }
    if (!montage.ffmpegAvailable()) {
      return ctx.reply("⚠️ ffmpeg o'rnatilmagan — avto-montaj ishlamaydi. Montaj rejasini matn orqali so'rashingiz mumkin.");
    }
    const file = path.join(userDir(ctx.from.id), `clip_${crypto.randomBytes(4).toString("hex")}.mp4`);
    let info;
    try {
      await downloadFile(ctx, media.file_id, file);
      info = await montage.probe(file);
    } catch (e) {
      return ctx.reply(`❌ Videoni o'qib bo'lmadi: ${e.message}`);
    }
    const clips = [...(ctx.fsm.data.clips || []), { path: file, ...info }];
    ctx.fsm.update({ clips });
    await ctx.reply(`📥 Klip ${clips.length} qabul qilindi (${info.duration} s). Yana yuboring yoki «${BTN.montage}» ni bosing.`);
  });

  chatting.hears(BTN.clearClips, async (ctx) => {
    ctx.fsm.update({ clips: [] });
    fs.rmSync(userDir(ctx.from.id), { recursive: true, force: true });
    await ctx.reply("🗑 Kliplar o'chirildi.");
  });

  chatting.hears(BTN.montage, async (ctx) => {
    const clips = ctx.fsm.data.clips || [];
    if (!clips.length) return ctx.reply("Avval montaj uchun video kliplarni yuboring.");
    ctx.fsm.set("montage_instruction");
    await ctx.reply(
      `${clips.length} ta klip bor. Montaj bo'yicha talabingizni yozing.\n` +
        "Masalan: «30 soniyalik dinamik Reels, eng qiziq joylari, 2-klip bilan boshlansin».\n" +
        "Talab bo'lmasa «-» yuboring.",
    );
  });

  c.filter(inState("montage_instruction")).on("message:text", async (ctx) => {
    ctx.fsm.set("agent_chat");
    const text = ctx.message.text.trim();
    const instruction = text !== "-" ? text : "Talab yo'q, o'zing eng yaxshisini qil.";
    const clips = ctx.fsm.data.clips || [];
    const status = await ctx.reply("🧠 Claude montaj rejasini tuzmoqda...");
    let output;
    try {
      output = await withChatAction(ctx, "upload_video", async () => {
        const plan = await montage.buildPlan(clips, instruction);
        const segs = plan.segments
          .map((s) => `• Klip ${s.clip + 1}: ${s.start.toFixed(1)}–${s.end.toFixed(1)} s`)
          .join("\n");
        await ctx.api.editMessageText(
          ctx.chat.id, status.message_id, `✂️ Reja (${plan.format}):\n${segs}\n\n${plan.note}\n\n⏳ ffmpeg render qilmoqda...`,
        );
        return montage.render(clips, plan, userDir(ctx.from.id));
      });
    } catch (e) {
      if (e instanceof ConfigError) return ctx.reply(`⚠️ ${e.message}`);
      console.error("Montaj xatosi:", e);
      return ctx.reply(`❌ Montaj xatosi: ${e.message}`);
    }
    if (fs.statSync(output).size > MAX_TG_UPLOAD) {
      return ctx.reply(`✅ Tayyor, lekin fayl 50 MB dan katta — botdan yuborib bo'lmaydi.\nFayl: ${output}`);
    }
    await ctx.replyWithVideo(new InputFile(output), { caption: "✅ Montaj tayyor" });
  });

  chatting.on("message:text", (ctx) => runAgent(ctx, ctx.fsm.data.agent, ctx.message.text));
}
