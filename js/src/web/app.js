// Boshqaruv paneli (dashboard): ulanishlar, kontent, sekretar, agentlar, foydalanuvchilar
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import cookieSession from "cookie-session";
import express from "express";
import multer from "multer";

import { AGENTS } from "../agents/registry.js";
import * as animation from "../agents/animation.js";
import * as montage from "../agents/montage.js";
import { ffmpegAvailable } from "../agents/montage.js";
import * as claude from "../ai/claude.js";
import * as claudeCli from "../ai/claudeCli.js";
import * as media from "../ai/media.js";
import * as openai from "../ai/openai.js";
import { checkToken } from "../bot/manager.js";
import { notifyAccess } from "../bot/setup.js";
const ASSET_VERSION = Date.now().toString(36);

import { ADMIN_IDS, ADMIN_PANEL_PASSWORD, POSTS_MEDIA_DIR, PUBLIC_BASE_URL, SECRET_KEY, TIMEZONE } from "../config.js";
import * as db from "../db.js";
import * as instagram from "../integrations/instagram.js";
import * as publisher from "../publisher/service.js";
import { router as instagramRouter } from "../secretary/instagramWebhook.js";
import * as secretary from "../secretary/service.js";
import * as settings from "../settings.js";
import * as users from "../users.js";
import { fmtLocal, truncate } from "../utils.js";
import * as userbot from "../userbot/index.js";
import { registerExtras } from "./extras.js";
import { icon } from "./icons.js";

const here = path.dirname(fileURLToPath(import.meta.url));

// ---------- yordamchilar ----------
const mask = (v) => (v.length > 12 ? `${v.slice(0, 4)}••••${v.slice(-4)}` : v ? "••••" : "");

function flash(req, msg, ok = true) {
  req.session.flash = { msg: String(msg).slice(0, 400), ok };
}

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Kirishga urinishlarni cheklash (IP bo'yicha, 15 daqiqada 10 ta)
const attempts = new Map();
function loginBlocked(ip) {
  const a = attempts.get(ip);
  if (!a) return false;
  if (Date.now() > a.until) {
    attempts.delete(ip);
    return false;
  }
  return a.count >= 10;
}
function loginFailed(ip) {
  const a = attempts.get(ip) || { count: 0, until: Date.now() + 15 * 60_000 };
  a.count++;
  attempts.set(ip, a);
}

/** Oxirgi N kun uchun mahalliy sana kalitlari (YYYY-MM-DD). */
function lastDays(n) {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" });
  const days = [];
  for (let i = n - 1; i >= 0; i--) days.push(fmt.format(new Date(Date.now() - i * 86_400_000)));
  return { days, key: (iso) => fmt.format(new Date(iso)) };
}

function connectionStatus(manager) {
  const sub = claude.usesSubscription();
  return [
    { name: "Telegram bot", ok: manager.running, detail: manager.running ? `@${manager.username}` : manager.error || "Ishlamayapti" },
    {
      name: "Claude",
      ok: sub ? Boolean(claudeCli.executable()) : settings.isSet("anthropic_api_key"),
      detail: sub ? `Akkaunt · ${settings.get("claude_cli_model")}` : `API · ${settings.get("claude_model")}`,
    },
    { name: "OpenAI", ok: settings.isSet("openai_api_key"), detail: settings.get("openai_model") },
    { name: "Instagram", ok: settings.isSet("ig_user_id") && settings.isSet("ig_access_token"), detail: settings.isSet("ig_app_secret") ? "Webhook imzolangan" : "App Secret yo'q" },
    { name: "Telegram kanal", ok: settings.isSet("tg_channel_id"), detail: settings.get("tg_channel_id") || "Kiritilmagan" },
    { name: "ffmpeg", ok: ffmpegAvailable(), detail: ffmpegAvailable() ? "Video montaj tayyor" : "O'rnatilmagan" },
    (() => {
      const st = userbot.status();
      return { name: "Telegram akkaunt", ok: st.status === "online", detail: st.me?.name || (st.hasSession ? st.error || "Ulanmoqda" : "Ulanmagan") };
    })(),
  ];
}

// ---------- ilova ----------
export function createApp(manager) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");
  app.set("view engine", "ejs");
  app.set("views", path.join(here, "views"));

  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; script-src 'self'; frame-ancestors 'none'; form-action 'self'",
    });
    next();
  });

  // Instagram media URL ni o'zi yuklab olishi uchun post media ochiq beriladi (fayl nomlari tasodifiy)
  app.use("/media", express.static(POSTS_MEDIA_DIR, { index: false, fallthrough: false }));
  // ?v=... har ishga tushishda yangilanadi — yangilanishdan keyin brauzer eski CSS/JS ni ishlatmaydi
  app.use("/static", express.static(path.join(here, "public"), { maxAge: "7d" }));
  app.use(instagramRouter);

  app.use(express.urlencoded({ extended: false, limit: "1mb" }));
  app.use(express.json({ limit: "1mb" }));
  app.use(
    cookieSession({
      name: "aiagent_session",
      keys: [SECRET_KEY],
      maxAge: 7 * 24 * 3600 * 1000,
      httpOnly: true,
      sameSite: "lax",
      secure: PUBLIC_BASE_URL.startsWith("https://"),
    }),
  );

  // CSRF himoyasi va umumiy shablon o'zgaruvchilari
  app.use((req, res, next) => {
    if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString("hex");
    res.locals.csrf = req.session.csrf;
    res.locals.v = ASSET_VERSION;
    res.locals.flash = req.session.flash || null;
    req.session.flash = null;
    res.locals.icon = icon;
    res.locals.fmt = fmtLocal;
    res.locals.truncate = truncate;
    res.locals.path = req.path;
    res.locals.bot = { running: manager.running, username: manager.username, error: manager.error };
    res.locals.pendingCount = users.listAll().filter((u) => u.status === "pending").length;
    next();
  });

  const csrfOk = (req) => {
    const token = req.body?._csrf || req.get("X-CSRF-Token") || "";
    return safeEqual(token, req.session.csrf);
  };

  // ---------- kirish ----------
  app.get("/login", (req, res) => {
    if (req.session.auth) return res.redirect("/");
    res.render("login", { error: null, noPassword: !ADMIN_PANEL_PASSWORD });
  });

  app.post("/login", (req, res) => {
    const ip = req.ip;
    const render = (error, code = 401) => res.status(code).render("login", { error, noPassword: !ADMIN_PANEL_PASSWORD });
    if (!csrfOk(req)) return render("Sahifa eskirdi, qayta urinib ko'ring.", 400);
    if (loginBlocked(ip)) return render("Juda ko'p urinish. 15 daqiqadan keyin qayta urinib ko'ring.", 429);
    if (ADMIN_PANEL_PASSWORD && safeEqual(req.body.password || "", ADMIN_PANEL_PASSWORD)) {
      attempts.delete(ip);
      req.session.auth = true;
      req.session.csrf = crypto.randomBytes(24).toString("hex");
      db.logEvent("system", "Panelga kirildi");
      return res.redirect("/");
    }
    loginFailed(ip);
    render("Parol noto'g'ri");
  });

  // Shu nuqtadan keyingi hamma sahifalar faqat kirgan foydalanuvchi uchun
  app.use((req, res, next) => {
    if (!req.session.auth) {
      if (req.path.startsWith("/api/")) return res.status(401).json({ error: "Kirish talab qilinadi" });
      return res.redirect("/login");
    }
    if (req.method === "POST" && !req.is("multipart/form-data") && !csrfOk(req)) {
      return res.status(403).send("CSRF token noto'g'ri. Sahifani yangilab qayta urinib ko'ring.");
    }
    next();
  });

  app.post("/logout", (req, res) => {
    req.session = null;
    res.redirect("/login");
  });

  // ---------- bosh sahifa ----------
  app.get("/", (req, res) => {
    const { days, key } = lastDays(14);
    const since = new Date(Date.now() - 15 * 86_400_000).toISOString();
    const platforms = ["ig_dm", "ig_comment", "tg_business", "tg_group"];

    const secByDay = Object.fromEntries(days.map((d) => [d, Object.fromEntries(platforms.map((p) => [p, 0]))]));
    for (const r of db.all("SELECT platform, created_at FROM secretary_history WHERE role='assistant' AND created_at >= ?", since)) {
      const d = key(r.created_at);
      if (secByDay[d] && secByDay[d][r.platform] !== undefined) secByDay[d][r.platform]++;
    }
    const agentByDay = Object.fromEntries(days.map((d) => [d, 0]));
    for (const r of db.all("SELECT created_at FROM agent_history WHERE role='assistant' AND created_at >= ?", since)) {
      const d = key(r.created_at);
      if (agentByDay[d] !== undefined) agentByDay[d]++;
    }

    const count = (sql, ...p) => Number(db.get(sql, ...p)?.n || 0);
    const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const todayStats = secretary.statsToday();
    const kpis = {
      scheduled: count("SELECT COUNT(*) n FROM posts WHERE status IN ('scheduled','publishing')"),
      publishedWeek: count("SELECT COUNT(*) n FROM posts WHERE status IN ('published','partial') AND published_at >= ?", weekAgo),
      failedWeek: count("SELECT COUNT(*) n FROM posts WHERE status='failed' AND published_at >= ?", weekAgo),
      repliesToday: Object.entries(todayStats).filter(([p]) => p !== "test").reduce((a, [, n]) => a + n, 0),
      repliesWeek: count("SELECT COUNT(*) n FROM secretary_history WHERE role='assistant' AND platform!='test' AND created_at >= ?", weekAgo),
      agentWeek: count("SELECT COUNT(*) n FROM agent_history WHERE role='assistant' AND created_at >= ?", weekAgo),
      agentUsersWeek: count("SELECT COUNT(DISTINCT user_id) n FROM agent_history WHERE created_at >= ?", weekAgo),
    };

    res.render("overview", {
      title: "Bosh sahifa",
      kpis,
      charts: {
        days,
        secretary: { platforms: platforms.map((p) => ({ key: p, name: secretary.PLATFORM_NAMES[p] })), byDay: secByDay },
        agents: agentByDay,
      },
      connections: connectionStatus(manager),
      upcoming: publisher.listPosts(["scheduled", "publishing"], 50).sort((a, b) => a.publish_at.localeCompare(b.publish_at)).slice(0, 5),
      events: db.all("SELECT * FROM events ORDER BY id DESC LIMIT 8"),
      targetNames: publisher.TARGET_NAMES,
    });
  });

  // ---------- kontent ----------
  const upload = multer({
    storage: multer.diskStorage({
      destination: POSTS_MEDIA_DIR,
      filename: (req, file, cb) => {
        const ext = file.mimetype.startsWith("video/") ? ".mp4" : ".jpg";
        cb(null, crypto.randomUUID().replaceAll("-", "") + ext);
      },
    }),
    limits: { fileSize: 100 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => cb(null, ["image/jpeg", "image/png", "video/mp4", "video/quicktime"].includes(file.mimetype)),
  });

  app.get("/posts", (req, res) => {
    const tab = req.query.tab === "history" ? "history" : "queue";
    const statuses = tab === "queue" ? ["scheduled", "publishing"] : ["published", "partial", "failed", "cancelled"];
    let posts = publisher.listPosts(statuses, 100);
    if (tab === "queue") posts = posts.sort((a, b) => a.publish_at.localeCompare(b.publish_at));
    const draft = req.session.draft || { text: "", targets: ["telegram"], when: "now", publishAt: "" };
    delete req.session.draft;
    res.render("posts", {
      title: "Kontent",
      draft,
      tab,
      posts,
      statusNames: publisher.STATUS_NAMES,
      targetNames: publisher.TARGET_NAMES,
      counts: {
        queue: Number(db.get("SELECT COUNT(*) n FROM posts WHERE status IN ('scheduled','publishing')").n),
        history: Number(db.get("SELECT COUNT(*) n FROM posts WHERE status NOT IN ('scheduled','publishing')").n),
      },
      timezone: TIMEZONE,
    });
  });

  app.post("/posts", upload.single("media"), (req, res) => {
    const dropFile = () => req.file && fs.rmSync(req.file.path, { force: true });
    if (!csrfOk(req)) {
      dropFile();
      return res.status(403).send("CSRF token noto'g'ri.");
    }
    const targets = [].concat(req.body.targets || []).filter((t) => publisher.TARGET_NAMES[t]);
    const mediaType = req.file ? (req.file.mimetype.startsWith("video/") ? "video" : "photo") : null;
    const text = String(req.body.text || "").trim();
    const fail = (msg) => {
      dropFile();
      flash(req, msg, false);
      // Yozilgan matn yo'qolmasin (media faylni brauzer qayta yuborishi kerak)
      // cookie 4 KB dan oshmasligi uchun matn qisqartiriladi
      req.session.draft = { text: text.slice(0, 1200), targets, when: req.body.when === "later" ? "later" : "now", publishAt: String(req.body.publish_at || "").slice(0, 16) };
      res.redirect("/posts");
    };
    if (!targets.length) return fail("Kamida bitta manzil tanlang.");
    if (!text && !req.file) return fail("Post matni yoki media kerak.");
    const problems = publisher.validate(mediaType, targets);
    if (problems.length) return fail(problems.join(" "));
    let when = new Date();
    if (req.body.when === "later") {
      const m = String(req.body.publish_at || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
      when = m ? publisher.zonedToDate(...m.slice(1).map(Number)) : null;
      if (!when) return fail("Sana yoki vaqt noto'g'ri.");
      if (when < new Date(Date.now() - 60_000)) return fail("Bu vaqt o'tib ketgan.");
    }
    const id = publisher.createPost({ text, mediaPath: req.file?.path ?? null, mediaType, targets, publishAt: when });
    flash(req, `Post #${id} navbatga qo'shildi — ${fmtLocal(when.toISOString())}`);
    res.redirect("/posts");
  });

  app.post("/posts/:id/:action", (req, res) => {
    const id = Number(req.params.id);
    const action = req.params.action;
    let ok = false;
    if (action === "cancel") ok = publisher.cancel(id);
    else if (action === "retry") ok = publisher.retry(id);
    flash(req, ok ? `Post #${id}: bajarildi` : `Post #${id}: bu amalni bajarib bo'lmaydi`, ok);
    res.redirect(req.get("Referer")?.includes("/posts") ? req.get("Referer") : "/posts");
  });

  // ---------- sekretar ----------
  app.get("/secretary", (req, res) => {
    const fields = settings.FIELDS.filter((f) => f.group === "secretary").map((f) => ({ ...f, value: settings.get(f.key) }));
    const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
    res.render("secretary", {
      title: "Sekretar",
      fields,
      openaiReady: settings.isSet("openai_api_key"),
      stats: secretary.statsSince(weekAgo),
      platformNames: secretary.PLATFORM_NAMES,
      conversations: secretary.recentConversations(40),
    });
  });

  app.post("/secretary", (req, res) => {
    for (const f of settings.FIELDS.filter((x) => x.group === "secretary")) {
      if (f.type === "bool") settings.set(f.key, req.body[f.key] ? "1" : "0");
      else if (req.body[f.key] !== undefined) settings.set(f.key, String(req.body[f.key]).trim());
    }
    db.logEvent("settings", "Sekretar sozlamalari yangilandi");
    flash(req, "Sekretar sozlamalari saqlandi");
    res.redirect("/secretary");
  });

  app.get("/secretary/chat", (req, res) => {
    const { platform = "", chat = "" } = req.query;
    const messages = secretary.conversation(String(platform), String(chat));
    if (!messages.length) return res.redirect("/secretary");
    res.render("chat", {
      title: "Suhbat",
      platformName: secretary.PLATFORM_NAMES[platform] || platform,
      chat,
      messages,
    });
  });

  app.post("/api/secretary/test", async (req, res) => {
    const text = String(req.body.text || "").slice(0, 2000);
    if (!text.trim()) return res.status(400).json({ error: "Xabar bo'sh" });
    const answer = await secretary.reply("test", `panel:${req.session.csrf.slice(0, 8)}`, text, "Panel");
    if (!answer) return res.status(502).json({ error: "Javob olinmadi — OpenAI kaliti va modelini tekshiring." });
    res.json({ answer });
  });

  registerExtras(app, { flash, csrfOk });

  // ---------- agentlar ----------
  app.get("/agents", (req, res) => {
    const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const stats = Object.fromEntries(
      db.all(
        `SELECT agent, COUNT(*) n, COUNT(DISTINCT user_id) u, MAX(created_at) last
         FROM agent_history WHERE role='assistant' GROUP BY agent`,
      ).map((r) => [r.agent, r]),
    );
    const week = Object.fromEntries(
      db.all("SELECT agent, COUNT(*) n FROM agent_history WHERE role='assistant' AND created_at >= ? GROUP BY agent", weekAgo)
        .map((r) => [r.agent, Number(r.n)]),
    );
    const recent = db.all(
      `SELECT h.agent, h.user_id, h.content, h.created_at FROM agent_history h
       WHERE h.role='user' ORDER BY h.id DESC LIMIT 15`,
    );
    res.render("agents", {
      title: "Agentlar",
      agents: Object.values(AGENTS),
      stats,
      week,
      recent: recent.map((r) => ({ ...r, userName: users.get(r.user_id)?.full_name || String(r.user_id) })),
      backend: claude.usesSubscription() ? `Claude akkaunti · ${settings.get("claude_cli_model")}` : `Claude API · ${settings.get("claude_model")}`,
    });
  });

  // ---------- foydalanuvchilar ----------
  app.get("/users", (req, res) => {
    res.render("users", {
      title: "Foydalanuvchilar",
      rows: users.listAll(),
      owners: [...ADMIN_IDS].sort(),
      roleNames: users.ROLE_NAMES,
      statusNames: users.STATUS_NAMES,
    });
  });

  app.post("/users/add", async (req, res) => {
    const raw = String(req.body.tg_id || "").trim();
    if (!/^-?\d+$/.test(raw)) {
      flash(req, "Telegram ID faqat raqamlardan iborat bo'lishi kerak", false);
      return res.redirect("/users");
    }
    users.grant(Number(raw), String(req.body.role || "user"), String(req.body.note || "").trim());
    await notifyAccess(manager.api, Number(raw), true);
    db.logEvent("user", `${raw} ga ruxsat berildi (panel)`);
    flash(req, `${raw} ga ruxsat berildi`);
    res.redirect("/users");
  });

  app.post("/users/:id/:action", async (req, res) => {
    const id = Number(req.params.id);
    const messages = { grant: "Ruxsat berildi", revoke: "Ruxsat olib qo'yildi", role: "Rol o'zgartirildi", delete: "Ro'yxatdan o'chirildi" };
    switch (req.params.action) {
      case "grant":
        users.grant(id, String(req.body.role || "user"));
        await notifyAccess(manager.api, id, true);
        break;
      case "revoke":
        users.revoke(id);
        await notifyAccess(manager.api, id, false);
        break;
      case "role":
        users.setRole(id, String(req.body.role || "user"));
        break;
      case "delete":
        users.remove(id);
        break;
      default:
        flash(req, "Noma'lum amal", false);
        return res.redirect("/users");
    }
    db.logEvent("user", `${id}: ${messages[req.params.action]} (panel)`);
    flash(req, `${id}: ${messages[req.params.action]}`);
    res.redirect("/users");
  });

  // ---------- ulanishlar ----------
  app.get("/settings", (req, res) => {
    const groups = Object.entries(settings.GROUPS).map(([key, meta]) => ({
      key,
      ...meta,
      fields: settings.FIELDS.filter((f) => f.group === key).map((f) => {
        const value = settings.get(f.key);
        return { ...f, value: f.secret ? "" : value, masked: f.secret ? mask(value) : "", type: f.type || (f.secret ? "password" : "text") };
      }),
    }));
    res.render("settings", {
      title: "Ulanishlar",
      groups,
      backend: settings.get("claude_backend"),
      webhookUrl: PUBLIC_BASE_URL ? `${PUBLIC_BASE_URL}/webhooks/instagram` : null,
      verifyToken: settings.get("ig_verify_token"),
      claudeCliFound: Boolean(claudeCli.executable()),
      claudeTokenSet: settings.isSet("claude_oauth_token"),
      installHint: claudeCli.INSTALL_HINT,
      hasDisplay: claudeCli.hasDisplay(),
    });
  });

  /** Formani saqlaydi. { error, tokenChanged } */
  async function saveForm(body) {
    let tokenChanged = false;
    const newToken = String(body.bot_token || "").trim();
    if (body.bot_token__clear) tokenChanged = true;
    else if (newToken && newToken !== settings.get("bot_token")) {
      try {
        await checkToken(newToken);
      } catch (e) {
        return { error: `Bot tokeni saqlanmadi: ${e.message}` };
      }
      tokenChanged = true;
    }
    for (const f of settings.FIELDS) {
      if (f.group === "secretary") continue;
      if (!(f.key in body) && !body[`${f.key}__clear`]) continue;
      const value = String(body[f.key] ?? "").trim();
      if (f.secret) {
        if (body[`${f.key}__clear`]) settings.set(f.key, "");
        else if (value) settings.set(f.key, value); // bo'sh qoldirilsa — eski qiymat saqlanadi
      } else {
        settings.set(f.key, value);
      }
    }
    return { tokenChanged };
  }

  async function saveAndApply(body) {
    const { error, tokenChanged } = await saveForm(body);
    if (error) return { ok: false, msg: error };
    db.logEvent("settings", "Ulanish sozlamalari yangilandi");
    if (tokenChanged) {
      await manager.restart();
      return manager.running
        ? { ok: true, msg: `Saqlandi. Bot yangi token bilan ishga tushdi: @${manager.username}` }
        : { ok: false, msg: `Saqlandi, lekin bot ishga tushmadi: ${manager.error}` };
    }
    return { ok: true, msg: "Saqlandi" };
  }

  app.post("/settings", async (req, res) => {
    const { ok, msg } = await saveAndApply(req.body);
    flash(req, msg, ok);
    res.redirect("/settings");
  });

  app.post("/settings/bot/restart", async (req, res) => {
    await manager.restart();
    flash(req, manager.running ? `Bot qayta ishga tushdi: @${manager.username}` : `Bot ishga tushmadi: ${manager.error}`, manager.running);
    res.redirect("/settings");
  });

  app.post("/settings/claude/login", async (req, res) => {
    const saved = await saveAndApply(req.body);
    if (!saved.ok) {
      flash(req, saved.msg, false);
      return res.redirect("/settings");
    }
    settings.set("claude_backend", "subscription"); // «Claude bilan kirish» — akkaunt orqali ulanish
    try {
      if (claudeCli.panelLoginSupported()) {
        await claudeCli.startLogin();
        return res.redirect("/settings/claude/login");
      }
      flash(req, `${claudeCli.openLogin()} Keyin «Tekshirish» ni bosing.`);
    } catch (e) {
      flash(req, `Claude login: ${e.message}`, false);
    }
    res.redirect("/settings");
  });

  // Kirish havolasi va kod kiritish sahifasi
  app.get("/settings/claude/login", (req, res) => {
    const url = claudeCli.loginUrl();
    if (!url) {
      flash(req, "Kirish jarayoni topilmadi yoki muddati tugadi. «Claude bilan kirish» ni qaytadan bosing.", false);
      return res.redirect("/settings");
    }
    res.render("claude-login", { title: "Claude akkauntiga kirish", url });
  });

  app.post("/settings/claude/login/code", async (req, res) => {
    let token;
    try {
      token = await claudeCli.submitCode(req.body.code);
    } catch (e) {
      flash(req, e.message, false);
      return res.redirect(claudeCli.loginUrl() ? "/settings/claude/login" : "/settings");
    }
    settings.set("claude_oauth_token", token);
    settings.set("claude_backend", "subscription");
    db.logEvent("settings", "Claude akkauntiga kirildi");
    try {
      await claude.ping();
      flash(req, "Claude akkauntiga ulandi — agentlar ishlashga tayyor.");
    } catch (e) {
      flash(req, `Kirildi va saqlandi, lekin sinov so'rovi xato berdi: ${e.message}`, false);
    }
    res.redirect("/settings");
  });

  app.post("/settings/claude/login/cancel", (req, res) => {
    claudeCli.cancelLogin();
    flash(req, "Kirish bekor qilindi.");
    res.redirect("/settings");
  });

  app.post("/settings/test/:service", async (req, res) => {
    const service = req.params.service;
    const saved = await saveAndApply(req.body); // avval kiritilganlarni saqlaymiz
    if (!saved.ok) {
      flash(req, saved.msg, false);
      return res.redirect("/settings");
    }
    const names = { claude: "Claude", openai: "OpenAI", instagram: "Instagram", bot: "Telegram bot", telegram: "Telegram kanal", video: "Video" };
    try {
      let info;
      if (service === "claude") info = await claude.ping();
      else if (service === "openai") info = await openai.ping();
      else if (service === "instagram") {
        const me = await instagram.getMe();
        info = `@${me.username} (id ${me.user_id || me.id})`;
      } else if (service === "bot") {
        if (!manager.running) throw new Error(manager.error || "Bot ishlamayapti");
        info = `@${manager.username}`;
      } else if (service === "telegram") {
        const api = manager.api;
        if (!api) throw new Error("Bot ishlamayapti — avval bot tokenini kiriting");
        const channel = settings.get("tg_channel_id");
        if (!channel) throw new Error("Kanal kiritilmagan");
        const chat = await api.getChat(channel);
        const member = await api.getChatMember(chat.id, manager.bot.botInfo.id);
        info = `${chat.title} — bot holati: ${member.status}`;
      } else if (service === "video") {
        if (!montage.ffmpegAvailable()) throw new Error("ffmpeg o'rnatilmagan (sudo apt install -y ffmpeg)");
        if (!media.available()) throw new Error("OpenAI kaliti kiritilmagan — diktor va rasmlar uchun kerak");
        const tmp = path.join(os.tmpdir(), `tts_test_${Date.now()}.mp3`);
        try {
          await media.speak("Salom! Bu diktor ovozi sinovi.", tmp);
        } finally {
          fs.rmSync(tmp, { force: true });
        }
        info = `ffmpeg bor, diktor ovozi ishlayapti, shrift: ${animation.fontPath() ? "bor" : "yo'q (sudo apt install fonts-dejavu-core)"}`;
      } else throw new Error("Noma'lum xizmat");
      flash(req, `${names[service]}: ishlayapti ✓ ${truncate(String(info), 120)}`);
    } catch (e) {
      flash(req, `${names[service] || service}: xato — ${e.message}`, false);
    }
    res.redirect("/settings");
  });

  app.use((req, res) => res.status(404).render("error", { title: "Topilmadi", message: "Bunday sahifa yo'q." }));
  app.use((err, req, res, next) => {
    console.error("Panel xatosi:", err);
    if (res.headersSent) return next(err);
    res.status(500).render("error", { title: "Xato", message: "Kutilmagan xato yuz berdi. Loglarni tekshiring." });
  });

  return app;
}
