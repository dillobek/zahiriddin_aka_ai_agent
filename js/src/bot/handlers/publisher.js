// Kontent joylash: post yaratish, rejalashtirish, navbat (AI ishlatilmaydi)
import crypto from "node:crypto";
import path from "node:path";

import { InlineKeyboard } from "grammy";

import { POSTS_MEDIA_DIR } from "../../config.js";
import * as publisher from "../../publisher/service.js";
import { fmtLocal, truncate } from "../../utils.js";
import { BTN, downloadFile, inState, MAX_TG_DOWNLOAD } from "../common.js";

const kb = (rows) => {
  const k = new InlineKeyboard();
  rows.forEach((row, i) => {
    for (const [text, data] of row) k.text(text, data);
    if (i < rows.length - 1) k.row();
  });
  return k;
};

export async function startPostFlow(ctx, prefill = "") {
  ctx.fsm.clear({ clips: ctx.fsm.data.clips });
  ctx.fsm.set("post_content", { prefill });
  if (prefill) {
    await ctx.reply(
      "✍️ Post matni Yozuvchidan olindi.\nEndi rasm yoki video yuboring (caption shart emas), yoki faqat matn bilan davom eting.",
      { reply_markup: kb([[["➡️ Mediasiz davom etish", "post:nomedia"]]]) },
    );
  } else {
    await ctx.reply("Post kontentini yuboring: matn, yoki rasm/video + caption.");
  }
}

function targetsKb(selected) {
  const row = Object.entries(publisher.TARGET_NAMES).map(([t, name]) => [
    `${selected.includes(t) ? "✅" : "▫️"} ${name}`, `post:t:${t}`,
  ]);
  return kb([row, [["➡️ Davom etish", "post:t:done"]]]);
}

export async function toTargets(ctx, text, mediaPath = null, mediaType = null) {
  const targets = ["telegram", ...(mediaType ? ["instagram"] : [])];
  ctx.fsm.set("post_targets", { text, mediaPath, mediaType, targets });
  const mediaNote = { photo: "🖼 rasm", video: "🎥 video" }[mediaType] || "📝 faqat matn";
  await ctx.reply(`Post: ${mediaNote}\n\n${truncate(text, 300) || "(matnsiz)"}\n\nQayerga joylansin?`, {
    reply_markup: targetsKb(targets),
  });
}

function save(ctx, when) {
  const d = ctx.fsm.data;
  const id = publisher.createPost({
    text: d.text, mediaPath: d.mediaPath, mediaType: d.mediaType, targets: d.targets, publishAt: when, userId: ctx.from.id,
  });
  const where = d.targets.map((t) => publisher.TARGET_NAMES[t]).join(", ");
  ctx.fsm.clear({ clips: d.clips });
  return ctx.reply(`✅ Post #${id} navbatga qo'shildi.\n📍 ${where}\n🕓 ${fmtLocal(when.toISOString())}\n\nJoylangach sizga xabar beraman.`);
}

export function register(c) {
  c.hears(BTN.publish, async (ctx) => {
    ctx.fsm.clear({ clips: ctx.fsm.data.clips });
    await ctx.reply("📤 Kontent joylovchi", {
      reply_markup: kb([[["➕ Yangi post", "post:new"]], [["📋 Navbat", "post:queue"], ["📜 Tarix", "post:history"]]]),
    });
  });

  c.callbackQuery("post:new", async (ctx) => {
    await ctx.answerCallbackQuery();
    await startPostFlow(ctx);
  });

  // 1. kontent
  const content = c.filter(inState("post_content"));
  content.on("message:photo", async (ctx) => {
    const file = path.join(POSTS_MEDIA_DIR, `${crypto.randomUUID().replaceAll("-", "")}.jpg`);
    await downloadFile(ctx, ctx.message.photo.at(-1).file_id, file);
    await toTargets(ctx, ctx.message.caption || ctx.fsm.data.prefill || "", file, "photo");
  });
  content.on("message:video", async (ctx) => {
    if (ctx.message.video.file_size > MAX_TG_DOWNLOAD) {
      return ctx.reply("⚠️ Video 20 MB dan katta — bot uni yuklab ololmaydi. Kichikroq video yuboring.");
    }
    const file = path.join(POSTS_MEDIA_DIR, `${crypto.randomUUID().replaceAll("-", "")}.mp4`);
    await downloadFile(ctx, ctx.message.video.file_id, file);
    await toTargets(ctx, ctx.message.caption || ctx.fsm.data.prefill || "", file, "video");
  });
  content.on("message:text", (ctx) => toTargets(ctx, ctx.message.text));
  content.on("message", (ctx) =>
    ctx.reply("Matn, rasm (photo) yoki video yuboring. Faylni «hujjat» sifatida emas, oddiy yuboring."),
  );
  c.filter(inState("post_content")).callbackQuery("post:nomedia", async (ctx) => {
    await ctx.answerCallbackQuery();
    await toTargets(ctx, ctx.fsm.data.prefill || "");
  });

  // 2. manzillar
  c.filter(inState("post_targets")).callbackQuery(/^post:t:(\w+)$/, async (ctx) => {
    const key = ctx.match[1];
    let targets = ctx.fsm.data.targets || [];
    if (key !== "done") {
      targets = targets.includes(key) ? targets.filter((t) => t !== key) : [...targets, key];
      ctx.fsm.update({ targets });
      await ctx.editMessageReplyMarkup({ reply_markup: targetsKb(targets) });
      return ctx.answerCallbackQuery();
    }
    if (!targets.length) return ctx.answerCallbackQuery({ text: "Kamida bitta manzil tanlang", show_alert: true });
    await ctx.answerCallbackQuery();
    const problems = publisher.validate(ctx.fsm.data.mediaType, targets);
    if (problems.length) {
      return ctx.reply(`⚠️ ${problems.join("\n⚠️ ")}\n\nManzillarni o'zgartiring yoki sozlamalarni to'g'rilang.`);
    }
    ctx.fsm.set("post_time");
    await ctx.reply(
      "🕓 Qachon joylansin?\n\nVaqtni yozing:\n• 18:30 — bugun (o'tgan bo'lsa ertaga)\n• 09.12 18:30\n• 2026-12-09 18:30\n• +30m yoki +2h",
      { reply_markup: kb([[["⚡ Hozir", "post:now"]]]) },
    );
  });

  // 3. vaqt
  c.filter(inState("post_time")).callbackQuery("post:now", async (ctx) => {
    await ctx.answerCallbackQuery();
    await save(ctx, new Date());
  });
  c.filter(inState("post_time")).on("message:text", async (ctx) => {
    const when = publisher.parseTime(ctx.message.text);
    if (!when) return ctx.reply("Vaqtni tushunmadim yoki bunday sana yo'q. Masalan: 18:30 yoki 09.12 18:30");
    if (when < new Date()) return ctx.reply("Bu vaqt o'tib ketgan. Kelajakdagi vaqtni kiriting.");
    await save(ctx, when);
  });

  // navbat va tarix
  c.callbackQuery("post:queue", async (ctx) => {
    await ctx.answerCallbackQuery();
    const posts = publisher.listPosts(["scheduled", "publishing"], 30).sort((a, b) => a.publish_at.localeCompare(b.publish_at));
    if (!posts.length) return ctx.reply("📋 Navbat bo'sh.");
    const lines = ["📋 Navbatdagi postlar:\n"];
    const buttons = [];
    for (const p of posts) {
      lines.push(`#${p.id} — ${fmtLocal(p.publish_at)} — ${p.targets}\n   ${truncate((p.text || "(matnsiz)").replaceAll("\n", " "), 50)}`);
      if (p.status === "scheduled") buttons.push([[`❌ #${p.id} bekor qilish`, `post:cancel:${p.id}`]]);
    }
    await ctx.reply(lines.join("\n"), { reply_markup: buttons.length ? kb(buttons) : undefined });
  });

  c.callbackQuery(/^post:cancel:(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]);
    const ok = publisher.cancel(id);
    await ctx.answerCallbackQuery({ text: ok ? "Bekor qilindi" : "Bekor qilib bo'lmaydi", show_alert: !ok });
    if (ok) await ctx.reply(`🚫 Post #${id} bekor qilindi.`);
  });

  c.callbackQuery("post:history", async (ctx) => {
    await ctx.answerCallbackQuery();
    const posts = publisher.listPosts(["published", "partial", "failed", "cancelled"], 10);
    if (!posts.length) return ctx.reply("📜 Tarix bo'sh.");
    const lines = ["📜 Oxirgi postlar:\n"];
    for (const p of posts) {
      lines.push(`#${p.id} ${publisher.STATUS_EMOJI[p.status]} ${publisher.STATUS_NAMES[p.status]} — ${fmtLocal(p.publish_at)}`);
      if (p.result) lines.push(`   ${p.result.replaceAll("\n", "\n   ")}`);
    }
    await ctx.reply(lines.join("\n").slice(0, 4000));
  });
}
