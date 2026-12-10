// Panel: Brend, Mavzu scriptlari, Telegram akkaunt (sessiya) va Avto-xabarlar sahifalari
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import multer from "multer";

import * as animation from "../agents/animation.js";
import { ffmpegAvailable, probe } from "../agents/montage.js";
import * as brand from "../brand.js";
import { BRAND_DIR, FFMPEG_PATH, TIMEZONE } from "../config.js";
import * as db from "../db.js";
import * as publisher from "../publisher/service.js";
import * as scripts from "../secretary/scripts.js";
import * as settings from "../settings.js";
import * as userbot from "../userbot/index.js";

const HEX = /^#[0-9a-f]{6}$/i;
const WEEKDAYS = [[1, "Du"], [2, "Se"], [3, "Ch"], [4, "Pa"], [5, "Ju"], [6, "Sh"], [7, "Ya"]];
const KINDS = { once: "Bir marta", daily: "Har kuni", weekly: "Hafta kunlarida" };

// Brend namunaviy videosi (fon ishida tayyorlanadi)
const preview = { status: "idle", error: "", at: null };

async function renderPreview() {
  preview.status = "running";
  preview.error = "";
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "brand-preview-"));
  try {
    const b = brand.get();
    const name = b.name || "Sizning brendingiz";
    const board = {
      title: "Namuna",
      caption: "",
      scenes: [
        { layout: "hook", headline: `${name} — yangi daraja`, bullets: [], stat: null, narration: "", duration: 3.2 },
        {
          layout: "bullets", headline: "Nega aynan biz?",
          bullets: ["Sifat kafolati", "Tez va qulay xizmat", "Ishonchli jamoa"], stat: null, narration: "", duration: 4.2,
        },
        { layout: "cta", headline: b.cta || "Hoziroq bog'laning!", bullets: [], stat: null, narration: "", duration: 3.5 },
      ],
    };
    const result = await animation.produce(board, { workDir: work, voice: { mode: "none" } });
    fs.copyFileSync(result.output, brand.PREVIEW_FILE);
    preview.status = "done";
    preview.at = new Date().toISOString();
  } catch (e) {
    preview.status = "error";
    preview.error = e.message.slice(0, 300);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

export function registerExtras(app, { flash, csrfOk }) {
  // ================================================================ BREND
  const brandUpload = multer({
    dest: path.join(BRAND_DIR, "incoming"),
    limits: { fileSize: 15 * 1024 * 1024, files: 3 },
  });

  app.get("/brand", (req, res) => {
    const value = (k) => settings.get(k);
    res.render("brand", {
      title: "Brend",
      b: brand.get(),
      value,
      field: (k) => settings.FIELD_MAP[k],
      types: brand.BUSINESS_TYPES,
      motions: brand.MOTION_STYLES,
      hasLogo: brand.hasLogo(),
      hasMusic: brand.hasMusic(),
      hasFont: brand.hasFont(),
      hasPreview: fs.existsSync(brand.PREVIEW_FILE),
      preview,
      ffmpeg: ffmpegAvailable(),
      stamp: Date.now(),
    });
  });

  app.post("/brand", brandUpload.fields([{ name: "logo" }, { name: "music" }, { name: "font" }]), async (req, res) => {
    const files = Object.values(req.files || {}).flat();
    const cleanup = () => files.forEach((f) => fs.rmSync(f.path, { force: true }));
    if (!csrfOk(req)) {
      cleanup();
      return res.status(403).send("CSRF token noto'g'ri.");
    }
    const body = req.body;
    const problems = [];
    for (const k of ["brand_name", "brand_type", "brand_description", "brand_audience", "brand_tone", "brand_cta", "brand_contacts", "brand_motion", "brand_logo_corner"]) {
      if (body[k] !== undefined) settings.set(k, String(body[k]).trim().slice(0, 2000));
    }
    for (const k of ["brand_primary", "brand_secondary", "brand_accent", "brand_text_color"]) {
      const v = String(body[k] || "").trim();
      if (HEX.test(v)) settings.set(k, v.toLowerCase());
    }
    const vol = Number(body.brand_music_volume);
    if (Number.isFinite(vol)) settings.set("brand_music_volume", String(Math.min(100, Math.max(0, vol)) / 100));

    // Fayllar: ffmpeg orqali tekshirib, standart formatga o'tkaziladi
    const logo = req.files?.logo?.[0];
    if (logo) {
      if (!/^image\/(png|jpeg|webp)$/.test(logo.mimetype)) problems.push("Logo PNG, JPG yoki WEBP bo'lishi kerak.");
      else {
        const r = spawnSync(FFMPEG_PATH, ["-y", "-loglevel", "error", "-i", logo.path, "-vf", "scale='min(1200,iw)':-1,format=rgba", "-frames:v", "1", brand.LOGO_FILE], { windowsHide: true });
        if (r.status !== 0) problems.push("Logo faylini o'qib bo'lmadi.");
      }
    }
    const music = req.files?.music?.[0];
    if (music) {
      try {
        const info = await probe(music.path);
        if (!info.hasAudio) throw new Error();
        fs.copyFileSync(music.path, brand.MUSIC_FILE);
      } catch {
        problems.push("Musiqa faylini o'qib bo'lmadi (MP3/M4A/WAV yuboring).");
      }
    }
    const font = req.files?.font?.[0];
    if (font) {
      const head = fs.readFileSync(font.path).subarray(0, 4).toString("hex");
      if (!["00010000", "4f54544f", "74727565"].includes(head)) problems.push("Shrift TTF yoki OTF bo'lishi kerak.");
      else fs.copyFileSync(font.path, brand.FONT_FILE);
    }
    if (body.remove_logo) fs.rmSync(brand.LOGO_FILE, { force: true });
    if (body.remove_music) fs.rmSync(brand.MUSIC_FILE, { force: true });
    if (body.remove_font) fs.rmSync(brand.FONT_FILE, { force: true });
    cleanup();
    db.logEvent("settings", "Brend sozlamalari yangilandi");
    if (problems.length) flash(req, `Saqlandi, lekin: ${problems.join(" ")}`, false);
    else flash(req, "Brend saqlandi. Endi videolar shu ranglar va logo bilan chiqadi.");
    res.redirect("/brand");
  });

  const sendBrandFile = (file, type) => (req, res) => {
    if (!fs.existsSync(file)) return res.status(404).end();
    res.set("Cache-Control", "no-store");
    res.type(type).sendFile(file);
  };
  app.get("/brand/logo.png", sendBrandFile(brand.LOGO_FILE, "png"));
  app.get("/brand/music.mp3", sendBrandFile(brand.MUSIC_FILE, "mp3"));
  app.get("/brand/preview.mp4", sendBrandFile(brand.PREVIEW_FILE, "mp4"));

  app.post("/brand/preview", (req, res) => {
    if (!ffmpegAvailable()) return res.status(400).json({ error: "Serverda ffmpeg o'rnatilmagan" });
    if (preview.status !== "running") renderPreview();
    res.json({ status: "running" });
  });
  app.get("/api/brand/preview", (req, res) => res.json(preview));

  // ================================================================ SCRIPTLAR
  app.get("/scripts", (req, res) => {
    const list = scripts.list();
    const editing = req.query.edit ? scripts.get(Number(req.query.edit)) : null;
    const draft = req.session.scriptDraft || null;
    delete req.session.scriptDraft;
    res.render("scripts", {
      title: "Mavzu scriptlari",
      list,
      editing: draft || editing,
      modes: scripts.MODES,
      channels: scripts.CHANNELS,
      openaiReady: settings.isSet("openai_api_key"),
    });
  });

  app.post("/scripts", (req, res) => {
    const b = req.body;
    const data = {
      id: b.id ? Number(b.id) : null,
      title: String(b.title || "").trim().slice(0, 120),
      keywords: String(b.keywords || "").slice(0, 1000),
      body: String(b.body || "").replace(/\r\n/g, "\n").trim().slice(0, 4000),
      mode: b.mode,
      channels: [].concat(b.channels || []),
    };
    if (!data.title || !data.body) {
      req.session.scriptDraft = { ...data, body: data.body.slice(0, 1500), channels: data.channels.join(",") || "all" };
      flash(req, "Mavzu nomi va script matni majburiy.", false);
      return res.redirect("/scripts");
    }
    if (data.mode === "exact" && !scripts.parseKeywords(data.keywords).length) {
      req.session.scriptDraft = { ...data, body: data.body.slice(0, 1500), channels: data.channels.join(",") || "all" };
      flash(req, "«Aynan shu matn» rejimi uchun kamida bitta kalit so'z kerak.", false);
      return res.redirect("/scripts");
    }
    const id = scripts.save(data);
    db.logEvent("settings", `Script saqlandi: ${data.title}`);
    flash(req, data.id ? "Script yangilandi" : `«${data.title}» scripti qo'shildi`);
    res.redirect(`/scripts#s${id}`);
  });

  app.post("/scripts/:id/:action", (req, res) => {
    const id = Number(req.params.id);
    const row = scripts.get(id);
    if (!row) return res.redirect("/scripts");
    if (req.params.action === "toggle") scripts.toggle(id);
    else if (req.params.action === "delete") {
      scripts.remove(id);
      flash(req, `«${row.title}» o'chirildi`);
    }
    res.redirect("/scripts");
  });

  // ================================================================ TELEGRAM AKKAUNT
  app.get("/telegram", (req, res) => {
    res.render("telegram", {
      title: "Telegram akkaunt",
      st: userbot.status(),
      value: (k) => settings.get(k),
      apiHashMasked: settings.get("tg_api_hash") ? "••••" + settings.get("tg_api_hash").slice(-4) : "",
      scriptsCount: scripts.list().filter((s) => s.enabled).length,
      openaiReady: settings.isSet("openai_api_key"),
    });
  });

  const tgAction = (fn, ok) => async (req, res) => {
    try {
      const msg = await fn(req);
      flash(req, msg || ok);
    } catch (e) {
      flash(req, e.message, false);
    }
    res.redirect("/telegram");
  };

  app.post("/telegram/creds", tgAction(async (req) => {
    const id = String(req.body.tg_api_id || "").trim();
    const hash = String(req.body.tg_api_hash || "").trim();
    if (!/^\d{3,12}$/.test(id)) throw new Error("API ID faqat raqamlardan iborat bo'ladi.");
    if (hash && !/^[0-9a-f]{32}$/i.test(hash)) throw new Error("API hash 32 belgili (0-9, a-f) bo'ladi.");
    settings.set("tg_api_id", id);
    if (hash) settings.set("tg_api_hash", hash);
  }, "API ma'lumotlari saqlandi. Endi telefon raqam bilan kiring."));

  app.post("/telegram/login/phone", tgAction(async (req) => {
    await userbot.loginStart(req.body.phone);
  }, "Kod Telegram'ingizga yuborildi."));

  app.post("/telegram/login/code", tgAction(async (req) => {
    const r = await userbot.loginCode(req.body.code);
    if (r === "password") return "Akkauntda ikki bosqichli himoya bor — bulutli parolni kiriting.";
    db.logEvent("system", "Telegram akkaunt ulandi");
    return "Telegram akkaunt ulandi!";
  }));

  app.post("/telegram/login/password", tgAction(async (req) => {
    await userbot.loginPassword(req.body.password);
    db.logEvent("system", "Telegram akkaunt ulandi");
  }, "Telegram akkaunt ulandi!"));

  app.post("/telegram/login/cancel", tgAction(() => userbot.loginCancel(), "Bekor qilindi"));
  app.post("/telegram/reconnect", tgAction(() => userbot.restart(), "Qayta ulanildi"));
  app.post("/telegram/logout", tgAction(async () => {
    await userbot.logout();
    db.logEvent("system", "Telegram akkauntdan chiqildi");
  }, "Akkauntdan chiqildi, sessiya o'chirildi."));

  app.post("/telegram/settings", tgAction(async (req) => {
    for (const k of ["tg_user_autoreply", "tg_user_ai", "tg_user_contacts", "tg_user_groups_keywords"]) {
      settings.set(k, req.body[k] ? "1" : "0");
    }
    settings.set("tg_user_cooldown", String(Math.max(0, Math.min(86400, Number(req.body.tg_user_cooldown) || 0))));
    const hours = String(req.body.tg_user_hours || "").trim();
    if (hours && !/^\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}$/.test(hours)) throw new Error("Ish vaqti formati: 09:00-21:00");
    settings.set("tg_user_hours", hours);
  }, "Avto-javob sozlamalari saqlandi"));

  app.get("/api/telegram/dialogs", async (req, res) => {
    try {
      res.json({ dialogs: await userbot.dialogs() });
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  });

  // ================================================================ AVTO-XABARLAR
  app.get("/auto", (req, res) => {
    const rows = db.all("SELECT * FROM auto_messages ORDER BY enabled DESC, id DESC");
    const editing = req.query.edit ? db.get("SELECT * FROM auto_messages WHERE id=?", Number(req.query.edit)) : null;
    res.render("auto", {
      title: "Avto-xabarlar",
      rows: rows.map((r) => ({ ...r, next: userbot.nextRun(r) })),
      editing,
      kinds: KINDS,
      weekdays: WEEKDAYS,
      st: userbot.status(),
      toLocalInput: (iso) => {
        if (!iso) return "";
        const f = new Intl.DateTimeFormat("sv-SE", {
          timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
        });
        return f.format(new Date(iso)).replace(" ", "T");
      },
    });
  });

  app.post("/auto", (req, res) => {
    const b = req.body;
    const kind = KINDS[b.kind] ? b.kind : "daily";
    const chat = String(b.chat || "").trim().slice(0, 120);
    const text = String(b.text || "").replace(/\r\n/g, "\n").trim().slice(0, 4000);
    const fail = (m) => {
      flash(req, m, false);
      res.redirect(b.id ? `/auto?edit=${Number(b.id)}` : "/auto");
    };
    if (!chat) return fail("Qabul qiluvchini tanlang yoki @username kiriting.");
    if (!text) return fail("Xabar matni bo'sh.");
    let runAt = "";
    let time = "";
    let weekdays = "";
    if (kind === "once") {
      const m = String(b.run_at || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
      const when = m ? publisher.zonedToDate(...m.slice(1).map(Number)) : null;
      if (!when) return fail("Sana va vaqtni kiriting.");
      if (when < new Date(Date.now() - 60_000)) return fail("Bu vaqt o'tib ketgan.");
      runAt = when.toISOString();
    } else {
      time = String(b.time || "").trim();
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(time)) return fail("Vaqtni HH:MM formatida kiriting.");
      if (kind === "weekly") {
        weekdays = [].concat(b.weekdays || []).map(Number).filter((d) => d >= 1 && d <= 7).sort().join(",");
        if (!weekdays) return fail("Kamida bitta hafta kunini tanlang.");
      }
    }
    const title = String(b.title || "").trim().slice(0, 120);
    const chatTitle = String(b.chat_title || "").trim().slice(0, 120);
    if (b.id) {
      db.run(
        "UPDATE auto_messages SET title=?, chat=?, chat_title=?, text=?, kind=?, run_at=?, time=?, weekdays=?, enabled=1, last_run=CASE WHEN ?='once' THEN NULL ELSE last_run END WHERE id=?",
        title, chat, chatTitle, text, kind, runAt, time, weekdays, kind, Number(b.id),
      );
      flash(req, "Avto-xabar yangilandi");
    } else {
      db.run(
        "INSERT INTO auto_messages(title, chat, chat_title, text, kind, run_at, time, weekdays, created_at) VALUES(?,?,?,?,?,?,?,?,?)",
        title, chat, chatTitle, text, kind, runAt, time, weekdays, db.nowIso(),
      );
      flash(req, "Avto-xabar qo'shildi");
    }
    res.redirect("/auto");
  });

  app.post("/auto/:id/:action", async (req, res) => {
    const id = Number(req.params.id);
    const row = db.get("SELECT * FROM auto_messages WHERE id=?", id);
    if (!row) return res.redirect("/auto");
    const action = req.params.action;
    if (action === "toggle") db.run("UPDATE auto_messages SET enabled = 1 - enabled WHERE id=?", id);
    else if (action === "delete") {
      db.run("DELETE FROM auto_messages WHERE id=?", id);
      flash(req, "O'chirildi");
    } else if (action === "send") {
      try {
        await userbot.sendAuto(row, { test: true });
        flash(req, `Yuborildi: ${row.chat_title || row.chat}`);
      } catch (e) {
        flash(req, `Yuborilmadi: ${e.message}`, false);
      }
    }
    res.redirect("/auto");
  });
}
