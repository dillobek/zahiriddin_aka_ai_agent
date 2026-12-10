// Video: ssenariy → (kadrlar bilan montaj | animatsion video) → diktor ovozi → tayyor video → joylash.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { InlineKeyboard, InputFile } from "grammy";

import * as animation from "../../agents/animation.js";
import * as montage from "../../agents/montage.js";
import { HANDOFF_PROMPTS } from "../../agents/prompts.js";
import { AGENTS } from "../../agents/registry.js";
import { ConfigError } from "../../ai/errors.js";
import * as media from "../../ai/media.js";
import { MONTAGE_DIR, POSTS_MEDIA_DIR } from "../../config.js";
import * as publisher from "../../publisher/service.js";
import { truncate } from "../../utils.js";
import {
  agentMenu, BTN, downloadFile, inState, MAX_TG_DOWNLOAD, MAX_TG_UPLOAD, withChatAction,
} from "../common.js";
import { runAgent } from "./agents.js";
import { toTargets } from "./publisher.js";

const TARGET_ICON = { telegram: "📱", instagram: "📸" };

function userDir(userId) {
  const dir = path.join(MONTAGE_DIR, String(userId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

// Bitta foydalanuvchi bir vaqtda bitta video tayyorlaydi
const busy = new Set();

// Tayyor videolar (tugmalar uchun). Dastur qayta yonsa tozalanadi — video fayli joyida qoladi.
const videos = new Map();
function remember(entry) {
  const id = crypto.randomBytes(4).toString("hex");
  videos.set(id, entry);
  if (videos.size > 300) videos.delete(videos.keys().next().value);
  return id;
}

const videoState = (ctx) => ctx.fsm.data.video || {};
const setVideo = (ctx, patch) => ctx.fsm.update({ video: { ...videoState(ctx), ...patch } });

// ---------- 1. tanlov ----------
function choiceKb() {
  return new InlineKeyboard()
    .text("🎥 Kadrlar bilan montaj", "vid:footage").text("✨ Animatsion video", "vid:anim").row()
    .text("📝 Faqat montaj rejasi (matn)", "vid:plan");
}

/** Ssenariy Montajchiga berilganda: qanday video qilishni so'raydi. */
export async function offerVideo(ctx, scenario) {
  ctx.fsm.set("agent_chat", { agent: "editor", video: { scenario, voice: media.available() } });
  await ctx.reply("🎞 Ssenariy Montajchiga berildi.", { reply_markup: agentMenu("editor") });
  await ctx.reply(
    "Qanday video tayyorlaymiz?\n\n" +
      "🎥 Kadrlar bilan — o'zingiz olgan videolarni yuborasiz, ssenariy bo'yicha montaj qilaman.\n" +
      "✨ Animatsion — kadrlar kerak emas: brend ranglarida harakatlanuvchi grafika, logo, yozuvlar, musiqa va diktor.",
    { reply_markup: choiceKb() },
  );
}

// ---------- 3. tayyor video va joylash ----------
function askKb(id) {
  return new InlineKeyboard()
    .text("✅ Ha, joylash", `vp:yes:${id}`).text("🕓 Rejalashtirish", `vp:sched:${id}`).row()
    .text("✏️ Post matnini o'zgartirish", `vp:edit:${id}`).row()
    .text("❌ Hozircha yo'q", `vp:no:${id}`);
}

function targetsKb(id) {
  return new InlineKeyboard()
    .text("📱 Telegram", `vp:go:telegram:${id}`).text("📸 Instagram", `vp:go:instagram:${id}`).row()
    .text("🌐 Ikkalasiga", `vp:go:both:${id}`).row()
    .text("⬅️ Orqaga", `vp:back:${id}`);
}

/** Hali joylanmagan manzillar uchun tugmalar. */
function remainingKb(id, done) {
  const kb = new InlineKeyboard();
  let any = false;
  for (const t of Object.keys(publisher.TARGET_NAMES)) {
    if (done.includes(t)) continue;
    kb.text(`${TARGET_ICON[t]} ${publisher.TARGET_NAMES[t]}ga ham chiqarish`, `vp:go:${t}:${id}`).row();
    any = true;
  }
  return any ? kb : undefined;
}

const askText = (entry) =>
  `📤 Joylaymi?\n\n📝 Post matni:\n${truncate(entry.caption || "(matnsiz)", 700)}`;

/** Tayyor videoni yuboradi va joylashni so'raydi. */
async function deliver(ctx, file, caption, notes = []) {
  const size = fs.statSync(file).size;
  // Joylash uchun media papkasiga ko'chiramiz (Instagram uni PUBLIC_BASE_URL/media orqali oladi)
  const mediaPath = path.join(POSTS_MEDIA_DIR, `${crypto.randomUUID().replaceAll("-", "")}.mp4`);
  fs.copyFileSync(file, mediaPath);
  const id = remember({ path: mediaPath, caption: caption || "", done: [], userId: ctx.from.id });
  const info = notes.length ? `\n\nℹ️ ${notes.join("\nℹ️ ")}` : "";
  if (size > MAX_TG_UPLOAD) {
    await ctx.reply(`✅ Video tayyor (${(size / 1048576).toFixed(0)} MB) — Telegram bot orqali ko'rsatib bo'lmaydi, lekin joylash mumkin.${info}`);
  } else {
    await ctx.replyWithVideo(new InputFile(file), { caption: `✅ Video tayyor!${info}`.slice(0, 1024), supports_streaming: true });
  }
  await ctx.reply(askText(videos.get(id)), { reply_markup: askKb(id) });
}

async function publishTo(ctx, id, targets) {
  const entry = videos.get(id);
  if (!entry) return ctx.reply("Bu video topilmadi (bot qayta ishga tushgan bo'lishi mumkin). «📤 Kontent joylash» orqali yuboring.");
  targets = targets.filter((t) => !entry.done.includes(t));
  if (!targets.length) return ctx.reply("Bu video tanlangan joylarga allaqachon joylangan.");
  const problems = publisher.validate("video", targets);
  if (problems.length) return ctx.reply(`⚠️ ${problems.join("\n⚠️ ")}`, { reply_markup: remainingKb(id, entry.done) });

  const where = targets.map((t) => publisher.TARGET_NAMES[t]).join(" va ");
  const status = await ctx.reply(`⏳ ${where}ga joylanmoqda...${targets.includes("instagram") ? "\n(Instagram videoni 1-3 daqiqa qayta ishlaydi)" : ""}`);
  const result = await withChatAction(ctx, "upload_video", () =>
    publisher.publishNow(ctx.api, {
      text: entry.caption, mediaPath: entry.path, mediaType: "video", targets, userId: ctx.from.id,
    }),
  );
  entry.done = [...new Set([...entry.done, ...result.done])];
  const head = `${publisher.STATUS_EMOJI[result.status]} Post #${result.id}: ${publisher.STATUS_NAMES[result.status]}`;
  await ctx.api.editMessageText(ctx.chat.id, status.message_id, `${head}\n${result.results.join("\n")}`).catch(() => {});
  const kb = remainingKb(id, entry.done);
  if (kb) await ctx.reply("Boshqa joyga ham chiqaramizmi?", { reply_markup: kb });
  else await ctx.reply("🎉 Video hamma joyga joylandi!");
}

// ---------- 2a. animatsion video ----------
const NARRATOR_TEXT =
  "🎙 Diktorlikni kim qiladi?\n\n" +
  "🎤 O'zim o'qiyman — sizga matn yuboraman, uni ovozli xabar qilib o'qib yuborasiz. Videoda sizning ovozingiz bo'ladi.\n" +
  "🤖 O'zing qil — matnni AI diktor o'qiydi (OpenAI kaliti kerak).\n" +
  "🎵 Diktorsiz — faqat fon musiqasi va yozuvlar.";

function narratorKb() {
  return new InlineKeyboard()
    .text("🎤 O'zim o'qiyman", "vnar:own").text("🤖 O'zing qil", "vnar:ai").row()
    .text("🎵 Diktorsiz", "vnar:none");
}

async function askNarrator(ctx, scenario) {
  ctx.fsm.set("agent_chat", { agent: "editor" });
  setVideo(ctx, { scenario, board: null });
  await ctx.reply(NARRATOR_TEXT, { reply_markup: narratorKb() });
}

/** Sahnalar rejasini tuzadi (bir marta) — kerak bo'lsa keshdan. */
async function ensureBoard(ctx, status) {
  const v = videoState(ctx);
  if (v.board) return v.board;
  await ctx.api.editMessageText(ctx.chat.id, status.message_id, "🧠 Claude sahnalarni rejalashtirmoqda...").catch(() => {});
  const board = await withChatAction(ctx, "typing", () => animation.buildStoryboard(v.scenario));
  setVideo(ctx, { board });
  return board;
}

async function renderAnimation(ctx, voice) {
  const uid = ctx.from.id;
  if (busy.has(uid)) return ctx.reply("⏳ Oldingi video hali tayyorlanmoqda, biroz kuting.");
  if (!videoState(ctx).scenario) return ctx.reply("Ssenariy topilmadi. «✨ Animatsion video» ni qaytadan bosing.");
  busy.add(uid);
  const status = await ctx.reply("✨ Animatsion video tayyorlanmoqda... (odatda 2-5 daqiqa)");
  let last = "";
  const onProgress = async (text) => {
    if (text === last) return;
    last = text;
    await ctx.api.editMessageText(ctx.chat.id, status.message_id, `✨ Animatsion video\n${text}`).catch(() => {});
  };
  try {
    const board = await ensureBoard(ctx, status);
    const result = await withChatAction(ctx, "upload_video", () =>
      animation.produce(board, { workDir: userDir(uid), voice, onProgress }),
    );
    await onProgress(`✅ Tayyor${result.title ? `: «${result.title}»` : ""} (${Math.round(result.duration)} s)`);
    await deliver(ctx, result.output, result.caption, result.notes);
  } catch (e) {
    if (e instanceof ConfigError) await ctx.reply(`⚠️ ${e.message}`);
    else {
      console.error("Animatsiya xatosi:", e);
      await ctx.reply(`❌ Animatsion video xatosi: ${e.message}`);
    }
  } finally {
    busy.delete(uid);
  }
}

/** «O'zim o'qiyman»: matnni yuboradi va ovozli xabarni kutadi. */
async function askOwnVoice(ctx) {
  const status = await ctx.reply("🧠 Claude diktor matnini tayyorlamoqda...");
  let board;
  try {
    board = await ensureBoard(ctx, status);
  } catch (e) {
    return ctx.reply(e instanceof ConfigError ? `⚠️ ${e.message}` : `❌ Xato: ${e.message}`);
  }
  const text = animation.narrationText(board);
  const seconds = Math.round(text.split(/\s+/).length / 2.1);
  ctx.fsm.set("await_voice");
  await ctx.api.editMessageText(ctx.chat.id, status.message_id, "📝 Diktor matni tayyor.").catch(() => {});
  await ctx.reply(
    `🎤 Quyidagi matnni ovozli xabar qilib o'qib yuboring (taxminan ${seconds} soniya).\n` +
      "Shoshilmang, sahnalar orasida qisqa pauza qiling — video sizning ovozingizga moslanadi.\n\n" +
      text,
    {
      reply_markup: new InlineKeyboard()
        .text("🔄 Boshqa matn", "vnar:retext").text("🤖 AI o'qisin", "vnar:ai").row()
        .text("❌ Bekor qilish", "vnar:cancel"),
    },
  );
}
// ---------- 2b. kadrlar bilan montaj ----------
async function runMontage(ctx, instruction) {
  const uid = ctx.from.id;
  if (busy.has(uid)) return ctx.reply("⏳ Oldingi video hali tayyorlanmoqda, biroz kuting.");
  const clips = ctx.fsm.data.clips || [];
  if (!clips.length) return ctx.reply("Avval montaj uchun video kliplarni yuboring.");
  const { scenario = "", voice = false } = videoState(ctx);
  const useVoice = voice && media.available();
  busy.add(uid);
  const status = await ctx.reply("🧠 Claude montaj rejasini tuzmoqda...");
  try {
    const { output, plan } = await withChatAction(ctx, "upload_video", async () => {
      const plan = await montage.buildPlan(clips, instruction, { scenario, voice: useVoice });
      const segs = plan.segments.map((s) => `• Klip ${s.clip + 1}: ${s.start.toFixed(1)}–${s.end.toFixed(1)} s`).join("\n");
      await ctx.api.editMessageText(
        ctx.chat.id, status.message_id,
        `✂️ Reja (${plan.format}):\n${segs}\n\n${plan.note}\n\n⏳ Render qilinmoqda${plan.voiceover ? " va diktor ovozi yozilmoqda" : ""}...`,
      ).catch(() => {});
      return { plan, output: await montage.render(clips, plan, userDir(uid)) };
    });
    const notes = voice && !useVoice ? ["OpenAI kaliti yo'q — diktor ovozisiz tayyorlandi."] : [];
    await deliver(ctx, output, plan.caption, notes);
  } catch (e) {
    if (e instanceof ConfigError) await ctx.reply(`⚠️ ${e.message}`);
    else {
      console.error("Montaj xatosi:", e);
      await ctx.reply(`❌ Montaj xatosi: ${e.message}`);
    }
  } finally {
    busy.delete(uid);
  }
}

/** Animatsiya uchun ssenariy: joriy video ssenariysi yoki Ssenaristning oxirgi javobi. */
const currentScenario = (ctx) => videoState(ctx).scenario || AGENTS.scenarist.lastAnswer(ctx.from.id) || "";

export function register(c) {
  // ----- tanlov tugmalari -----
  c.callbackQuery("vid:footage", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!montage.ffmpegAvailable()) return ctx.reply("⚠️ Serverda ffmpeg o'rnatilmagan: sudo apt install -y ffmpeg");
    ctx.fsm.set("agent_chat", { agent: "editor" });
    setVideo(ctx, { mode: "footage" });
    await ctx.reply(
      "🎥 Kadrlarni yuboring (har biri 20 MB gacha, bir nechta bo'lsa ham bo'ladi).\n" +
        `Hammasini yuborgach «${BTN.montage}» ni bosing — ssenariy bo'yicha montaj qilaman.`,
      { reply_markup: agentMenu("editor") },
    );
  });

  c.callbackQuery("vid:anim", async (ctx) => {
    await ctx.answerCallbackQuery();
    const scenario = currentScenario(ctx);
    if (!scenario) {
      ctx.fsm.set("anim_topic");
      return ctx.reply("Ssenariy topilmadi. Mavzu yoki ssenariyni yozing:");
    }
    await askNarrator(ctx, scenario);
  });

  // ----- diktor tanlovi -----
  c.callbackQuery(/^vnar:(own|ai|none|retext|cancel)$/, async (ctx) => {
    const choice = ctx.match[1];
    if (choice === "ai" && !media.available()) {
      return ctx.answerCallbackQuery({
        text: "AI diktor uchun OpenAI kaliti kerak (panel → Ulanishlar → OpenAI). Hozircha «O'zim o'qiyman» yoki «Diktorsiz» ni tanlang.",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    if (choice === "cancel") {
      ctx.fsm.set("agent_chat", { agent: "editor" });
      return ctx.reply("Bekor qilindi.");
    }
    if (choice === "retext") {
      setVideo(ctx, { board: null });
      return askOwnVoice(ctx);
    }
    if (choice === "own") return askOwnVoice(ctx);
    ctx.fsm.set("agent_chat", { agent: "editor" });
    await renderAnimation(ctx, { mode: choice });
  });

  // Foydalanuvchining ovozli xabari — diktor sifatida
  const awaiting = c.filter(inState("await_voice"));
  awaiting.on(["message:voice", "message:audio"], async (ctx) => {
    const file = ctx.message.voice || ctx.message.audio;
    if (file.file_size && file.file_size > MAX_TG_DOWNLOAD) return ctx.reply("⚠️ Fayl 20 MB dan katta. Qisqaroq yozib yuboring.");
    const dest = path.join(userDir(ctx.from.id), `voice_${crypto.randomBytes(4).toString("hex")}.ogg`);
    try {
      await downloadFile(ctx, file.file_id, dest);
      const { duration } = await montage.probe(dest);
      if (duration < 2) return ctx.reply("Ovozli xabar juda qisqa. Matnni to'liq o'qib yuboring.");
    } catch (e) {
      return ctx.reply(`❌ Ovozni o'qib bo'lmadi: ${e.message}`);
    }
    ctx.fsm.set("agent_chat", { agent: "editor" });
    await ctx.reply("🎤 Ovozingiz qabul qilindi! Endi videoni yig'aman.");
    await renderAnimation(ctx, { mode: "own", file: dest });
  });
  awaiting.on("message", (ctx) => ctx.reply("🎙 Matnni ovozli xabar qilib yuboring (mikrofon tugmasini bosib turing)."));

  c.callbackQuery("vid:plan", async (ctx) => {
    await ctx.answerCallbackQuery();
    const scenario = videoState(ctx).scenario;
    if (!scenario) return ctx.reply("Ssenariy topilmadi.");
    ctx.fsm.set("agent_chat", { agent: "editor" });
    await runAgent(ctx, "editor", HANDOFF_PROMPTS.editor(scenario));
  });

  // ----- Montajchi menyusi -----
  const chatting = c.filter(inState("agent_chat"));

  chatting.hears(BTN.animate, async (ctx) => {
    ctx.fsm.set("agent_chat", { agent: "editor" });
    const scenario = currentScenario(ctx);
    if (!scenario) {
      ctx.fsm.set("anim_topic");
      return ctx.reply("✨ Animatsion video uchun ssenariy yoki mavzuni yozing.\nMasalan: «Kofe do'koni uchun 30 soniyalik reklama».");
    }
    if (!videoState(ctx).scenario) setVideo(ctx, { scenario });
    await ctx.reply("Oxirgi ssenariy bo'yicha video qilamizmi?", {
      reply_markup: new InlineKeyboard()
        .text("✨ Ha, shu ssenariy bo'yicha", "vid:anim").row()
        .text("✍️ Yangi mavzu yozaman", "vid:newtopic"),
    });
  });

  c.callbackQuery("vid:newtopic", async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.fsm.set("anim_topic");
    await ctx.reply("Ssenariy yoki mavzuni yozing:");
  });

  c.filter(inState("anim_topic")).on("message:text", async (ctx) => {
    const scenario = ctx.message.text.trim();
    await askNarrator(ctx, scenario);
  });

  // ----- kliplarni qabul qilish -----
  chatting.on(["message:video", "message:video_note", "message:document"], async (ctx) => {
    const msg = ctx.message;
    const file = msg.video || msg.video_note || msg.document;
    if (msg.document && !String(msg.document.mime_type || "").startsWith("video/")) {
      return ctx.reply("Faqat video fayllar qabul qilinadi.");
    }
    if (ctx.fsm.data.agent !== "editor") return ctx.reply("Videolarni 🎞 Montajchi rejimida yuboring.");
    if (file.file_size && file.file_size > MAX_TG_DOWNLOAD) {
      return ctx.reply("⚠️ Fayl 20 MB dan katta — Telegram bot API uni yuklab ololmaydi. Siqib yoki bo'lib yuboring.");
    }
    if (!montage.ffmpegAvailable()) return ctx.reply("⚠️ Serverda ffmpeg o'rnatilmagan: sudo apt install -y ffmpeg");
    const dest = path.join(userDir(ctx.from.id), `clip_${crypto.randomBytes(4).toString("hex")}.mp4`);
    let info;
    try {
      await downloadFile(ctx, file.file_id, dest);
      info = await montage.probe(dest);
    } catch (e) {
      return ctx.reply(`❌ Videoni o'qib bo'lmadi: ${e.message}`);
    }
    const clips = [...(ctx.fsm.data.clips || []), { path: dest, ...info }];
    ctx.fsm.update({ clips });
    await ctx.reply(`📥 Kadr ${clips.length} qabul qilindi (${info.duration} s). Yana yuboring yoki «${BTN.montage}» ni bosing.`);
  });

  chatting.hears(BTN.clearClips, async (ctx) => {
    for (const clip of ctx.fsm.data.clips || []) fs.rmSync(clip.path, { force: true });
    ctx.fsm.update({ clips: [] });
    await ctx.reply("🗑 Kadrlar o'chirildi.");
  });

  chatting.hears(BTN.montage, async (ctx) => {
    const clips = ctx.fsm.data.clips || [];
    if (!clips.length) return ctx.reply("Avval montaj uchun video kadrlarni yuboring.");
    const { scenario, voice } = videoState(ctx);
    ctx.fsm.set("montage_instruction");
    const kb = new InlineKeyboard();
    if (scenario) kb.text("⚡ Ssenariy bo'yicha boshlash", "vid:montage:go").row();
    else kb.text("⚡ O'zing eng yaxshisini qil", "vid:montage:go").row();
    kb.text(`🎙 Diktor ovozi: ${voice ? "✅ yoqilgan" : "▫️ o'chirilgan"}`, "vid:mvoice");
    await ctx.reply(
      `${clips.length} ta kadr bor.${scenario ? " Ssenariy ham bor." : ""}\n` +
        "Qo'shimcha talabingiz bo'lsa yozing (masalan: «30 soniya, dinamik, 2-kadr bilan boshlansin») yoki tugmani bosing.",
      { reply_markup: kb },
    );
  });

  c.callbackQuery("vid:mvoice", async (ctx) => {
    const voice = !videoState(ctx).voice;
    if (voice && !media.available()) {
      return ctx.answerCallbackQuery({ text: "Diktor uchun OpenAI kaliti kerak (panel → Ulanishlar → OpenAI).", show_alert: true });
    }
    setVideo(ctx, { voice });
    await ctx.answerCallbackQuery({ text: voice ? "Diktor yoqildi" : "Diktor o'chirildi" });
    const kb = new InlineKeyboard()
      .text(videoState(ctx).scenario ? "⚡ Ssenariy bo'yicha boshlash" : "⚡ O'zing eng yaxshisini qil", "vid:montage:go").row()
      .text(`🎙 Diktor ovozi: ${voice ? "✅ yoqilgan" : "▫️ o'chirilgan"}`, "vid:mvoice");
    await ctx.editMessageReplyMarkup({ reply_markup: kb }).catch(() => {});
  });

  c.filter(inState("montage_instruction")).callbackQuery("vid:montage:go", async (ctx) => {
    await ctx.answerCallbackQuery();
    ctx.fsm.set("agent_chat", { agent: "editor" });
    const instruction = videoState(ctx).scenario
      ? "Ssenariy bo'yicha montaj qil."
      : "Talab yo'q, o'zing eng yaxshisini qil.";
    await runMontage(ctx, instruction);
  });

  c.filter(inState("montage_instruction")).on("message:text", async (ctx) => {
    ctx.fsm.set("agent_chat", { agent: "editor" });
    const text = ctx.message.text.trim();
    await runMontage(ctx, text && text !== "-" ? text : "Talab yo'q, o'zing eng yaxshisini qil.");
  });

  // ----- joylash -----
  c.callbackQuery(/^vp:(yes|back|no|sched|edit):(\w+)$/, async (ctx) => {
    const [, action, id] = ctx.match;
    const entry = videos.get(id);
    if (!entry) {
      await ctx.answerCallbackQuery({ text: "Video topilmadi — «📤 Kontent joylash» orqali yuboring.", show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery();
    if (action === "yes") return ctx.editMessageText(`${askText(entry)}\n\nQayerga joylaymiz?`, { reply_markup: targetsKb(id) });
    if (action === "back") return ctx.editMessageText(askText(entry), { reply_markup: askKb(id) });
    if (action === "no") {
      return ctx.editMessageText(`${askText(entry)}\n\n👌 Joylanmadi. Fikringiz o'zgarsa:`, {
        reply_markup: new InlineKeyboard().text("📤 Joylash", `vp:yes:${id}`),
      });
    }
    if (action === "sched") {
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
      return toTargets(ctx, entry.caption, entry.path, "video");
    }
    if (action === "edit") {
      ctx.fsm.set("vid_caption", { vidId: id });
      return ctx.reply("✏️ Yangi post matnini yuboring (caption, hashtaglar bilan):");
    }
  });

  c.filter(inState("vid_caption")).on("message:text", async (ctx) => {
    const id = ctx.fsm.data.vidId;
    const entry = videos.get(id);
    ctx.fsm.set("agent_chat", { agent: "editor" });
    if (!entry) return ctx.reply("Video topilmadi.");
    entry.caption = ctx.message.text.trim();
    await ctx.reply(askText(entry), { reply_markup: askKb(id) });
  });

  c.callbackQuery(/^vp:go:(telegram|instagram|both):(\w+)$/, async (ctx) => {
    const [, target, id] = ctx.match;
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
    await publishTo(ctx, id, target === "both" ? ["telegram", "instagram"] : [target]);
  });
}
