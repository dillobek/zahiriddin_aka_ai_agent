// Kontent joylovchi — AI ishlatmaydi. Navbatdagi postlarni vaqti kelganda joylaydi.
import path from "node:path";

import { InputFile } from "grammy";

import { PUBLIC_BASE_URL, TIMEZONE } from "../config.js";
import * as db from "../db.js";
import * as instagram from "../integrations/instagram.js";
import * as settings from "../settings.js";
import { splitText } from "../utils.js";

export const TARGET_NAMES = { telegram: "Telegram kanal", instagram: "Instagram" };
export const STATUS_NAMES = {
  scheduled: "Kutmoqda", publishing: "Joylanmoqda", published: "Joylandi",
  partial: "Qisman", failed: "Xato", cancelled: "Bekor qilindi",
};
export const STATUS_EMOJI = {
  scheduled: "🕓", publishing: "⏳", published: "✅", partial: "⚠️", failed: "❌", cancelled: "🚫",
};

// ---------- vaqt (TIMEZONE bo'yicha) ----------
const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TIMEZONE, hourCycle: "h23",
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

function zonedParts(date) {
  const p = Object.fromEntries(partsFmt.formatToParts(date).map((x) => [x.type, Number(x.value)]));
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, s: p.second };
}

/** TIMEZONE dagi devor soati -> Date (UTC). Mavjud bo'lmagan sana bo'lsa null. */
export function zonedToDate(y, mo, d, h, mi) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return null;
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const p = zonedParts(new Date(guess));
  const offset = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - guess;
  const date = new Date(guess - offset);
  const check = zonedParts(date);
  if (check.y !== y || check.mo !== mo || check.d !== d || check.h !== h || check.mi !== mi) return null;
  return date;
}

/** '18:30', '09.12 18:30', '2026-12-09 18:30', '+30m', '+2h' formatlarini tushunadi; aks holda null. */
export function parseTime(text) {
  text = String(text || "").trim().toLowerCase();
  const now = new Date();
  let m = text.match(/^\+(\d{1,4})\s*(m|min|daq|h|soat)$/);
  if (m) {
    const n = Number(m[1]);
    return new Date(now.getTime() + n * (["m", "min", "daq"].includes(m[2]) ? 60_000 : 3_600_000));
  }
  const today = zonedParts(now);
  m = text.match(/^(\d{1,2}):(\d{2})$/);
  if (m) {
    const date = zonedToDate(today.y, today.mo, today.d, Number(m[1]), Number(m[2]));
    if (!date) return null;
    return date > now ? date : new Date(date.getTime() + 86_400_000);
  }
  m = text.match(/^(\d{1,2})[./](\d{1,2})\s+(\d{1,2}):(\d{2})$/);
  if (m) {
    const [d, mo, h, mi] = m.slice(1).map(Number);
    const date = zonedToDate(today.y, mo, d, h, mi);
    if (date && date > now) return date;
    return zonedToDate(today.y + 1, mo, d, h, mi);
  }
  m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ t](\d{1,2}):(\d{2})$/);
  if (m) {
    const [y, mo, d, h, mi] = m.slice(1).map(Number);
    return zonedToDate(y, mo, d, h, mi);
  }
  return null;
}

// ---------- navbat ----------
export function createPost({ text, mediaPath = null, mediaType = null, targets, publishAt, userId = null }) {
  const id = db.run(
    `INSERT INTO posts(text, media_path, media_type, targets, publish_at, status, created_by, created_at)
     VALUES(?,?,?,?,?, 'scheduled', ?, ?)`,
    text || "", mediaPath, mediaType, targets.join(","), db.toIso(publishAt), userId, db.nowIso(),
  );
  db.logEvent("post", `Post #${id} navbatga qo'shildi (${targets.map((t) => TARGET_NAMES[t]).join(", ")})`);
  return id;
}

export function listPosts(statuses, limit = 50) {
  const marks = statuses.map(() => "?").join(",");
  return db.all(`SELECT * FROM posts WHERE status IN (${marks}) ORDER BY publish_at DESC LIMIT ?`, ...statuses, limit);
}

export const getPost = (id) => db.get("SELECT * FROM posts WHERE id=?", id);

export function cancel(id) {
  const row = getPost(id);
  if (row?.status !== "scheduled") return false;
  db.run("UPDATE posts SET status='cancelled' WHERE id=?", id);
  db.logEvent("post", `Post #${id} bekor qilindi`);
  return true;
}

/** Xato yoki qisman joylangan postni qayta navbatga qo'yadi (joylangan manzillar takrorlanmaydi). */
export function retry(id) {
  const row = getPost(id);
  if (!row || !["failed", "partial"].includes(row.status)) return false;
  db.run("UPDATE posts SET status='scheduled', publish_at=? WHERE id=?", db.nowIso(), id);
  db.logEvent("post", `Post #${id} qayta navbatga qo'yildi`);
  return true;
}

export function validate(mediaType, targets) {
  const problems = [];
  if (targets.includes("telegram") && !settings.get("tg_channel_id")) {
    problems.push("Telegram kanal ulanmagan (panel → Ulanishlar → Telegram kanal).");
  }
  if (targets.includes("instagram")) {
    if (!mediaType) problems.push("Instagram faqat rasm yoki video bilan joylanadi.");
    if (!PUBLIC_BASE_URL) problems.push("Instagram uchun .env da PUBLIC_BASE_URL kerak (media internetdan ochilishi shart).");
    if (!(settings.get("ig_user_id") && settings.get("ig_access_token"))) {
      problems.push("Instagram ulanmagan (panel → Ulanishlar → Instagram).");
    }
  }
  return problems;
}

// ---------- joylash ----------
async function publishTelegram(api, post) {
  const channel = settings.get("tg_channel_id");
  if (!channel) throw new Error("Telegram kanal sozlanmagan");
  const text = post.text || "";
  const captionFits = text.length <= 1024;
  let msg = null;
  if (["photo", "video"].includes(post.media_type) && post.media_path) {
    const file = new InputFile(post.media_path);
    const opts = captionFits && text ? { caption: text } : {};
    msg = post.media_type === "photo" ? await api.sendPhoto(channel, file, opts) : await api.sendVideo(channel, file, opts);
    if (!captionFits) for (const chunk of splitText(text)) await api.sendMessage(channel, chunk);
  } else {
    for (const chunk of splitText(text)) msg = await api.sendMessage(channel, chunk);
  }
  return msg ? `message_id=${msg.message_id}` : "ok";
}

async function publishInstagram(post) {
  if (!post.media_path || !PUBLIC_BASE_URL) throw new Error("Instagram uchun media va PUBLIC_BASE_URL kerak");
  const url = `${PUBLIC_BASE_URL}/media/${path.basename(post.media_path)}`;
  return `media_id=${await instagram.publish(url, post.text || "", post.media_type)}`;
}

async function publish(api, post) {
  const results = [];
  let ok = 0;
  const targets = post.targets.split(",").filter(Boolean);
  const done = (post.done_targets || "").split(",").filter(Boolean);
  for (const target of targets) {
    const name = TARGET_NAMES[target] || target;
    if (done.includes(target)) {
      ok++;
      results.push(`✅ ${name}: avval joylangan`);
      continue;
    }
    try {
      let info;
      if (target === "telegram") info = await publishTelegram(api, post);
      else if (target === "instagram") info = await publishInstagram(post);
      else continue;
      done.push(target);
      db.run("UPDATE posts SET done_targets=? WHERE id=?", done.join(","), post.id);
      ok++;
      results.push(`✅ ${name}: ${info}`);
    } catch (e) {
      console.error(`Joylashda xato (${target}):`, e);
      results.push(`❌ ${name}: ${e.message}`);
    }
  }
  const status = ok === targets.length ? "published" : ok ? "partial" : "failed";
  return { status, results };
}

/** Postni darhol joylaydi va natijani qaytaradi (bot o'zi javob yozadi, alohida xabar yuborilmaydi). */
export async function publishNow(api, { text, mediaPath, mediaType, targets, userId }) {
  const id = createPost({ text, mediaPath, mediaType, targets, publishAt: new Date(), userId });
  const post = getPost(id);
  const { status, results } = await runPost(api, post, { notify: false });
  const done = (getPost(id)?.done_targets || "").split(",").filter(Boolean);
  return { id, status, results, done };
}

export async function runPost(api, post, { notify = true } = {}) {
  db.run("UPDATE posts SET status='publishing' WHERE id=?", post.id);
  let status;
  let results;
  try {
    ({ status, results } = await publish(api, post));
  } catch (e) {
    status = "failed";
    results = [`❌ ${e.message}`];
  }
  db.run("UPDATE posts SET status=?, result=?, published_at=? WHERE id=?", status, results.join("\n"), db.nowIso(), post.id);
  db.logEvent(status === "published" ? "post" : "error", `Post #${post.id}: ${STATUS_NAMES[status]}`);
  if (notify && post.created_by) {
    const text = `📤 Post #${post.id} — ${STATUS_EMOJI[status]} ${STATUS_NAMES[status]}\n${results.join("\n")}`;
    await api.sendMessage(post.created_by, text).catch(() => {});
  }
  return { status, results };
}

const running = new Set();

/** Har intervalda navbatni tekshiradi. Har post alohida joylanadi — uzoq kutadigan video boshqalarni to'xtatmaydi. */
export function startScheduler(manager, intervalMs = 20_000) {
  // Dastur o'chib qolganda "publishing" holatida qolganlarni qaytaramiz (done_targets takrorlanmaydi)
  db.run("UPDATE posts SET status='scheduled' WHERE status='publishing'");
  const tick = () => {
    const api = manager.api;
    if (!api) return;
    try {
      const due = db.all("SELECT * FROM posts WHERE status='scheduled' AND publish_at <= ? ORDER BY publish_at", db.nowIso());
      for (const post of due) {
        db.run("UPDATE posts SET status='publishing' WHERE id=?", post.id);
        const task = runPost(api, post).finally(() => running.delete(task));
        running.add(task);
      }
    } catch (e) {
      console.error("Scheduler xatosi:", e);
    }
  };
  const timer = setInterval(tick, intervalMs);
  setTimeout(tick, 3000);
  console.log("Kontent joylovchi ishga tushdi");
  return () => clearInterval(timer);
}
