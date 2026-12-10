// Shaxsiy Telegram akkaunt (MTProto sessiya, GramJS):
//   • panel orqali kirish: telefon → kod → (bo'lsa) 2FA parol, sessiya bazada saqlanadi
//   • shaxsiy chatlarga avto-javob (avval mavzu scriptlari, keyin AI sekretar)
//   • guruhlarda kalit so'zga tayyor javob (ixtiyoriy)
//   • rejali avto-xabarlar (bir marta / har kuni / haftaning kunlarida)
import { Api, Logger, TelegramClient } from "telegram";
import { LogLevel } from "telegram/extensions/Logger.js";
import { StringSession } from "telegram/sessions/index.js";
import { NewMessage } from "telegram/events/index.js";

import { TIMEZONE } from "../config.js";
import * as db from "../db.js";
import { zonedToDate } from "../publisher/service.js";
import * as scripts from "../secretary/scripts.js";
import * as secretary from "../secretary/service.js";
import * as settings from "../settings.js";

const state = {
  client: null,
  status: "off", // off | connecting | online | error
  error: "",
  me: null,
  replied: 0,
  login: null, // {client, phone, hash, step: "code" | "password", hint}
};
const lastReply = new Map(); // chatId -> ms
let timer = null;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function credentials() {
  const apiId = Number(settings.get("tg_api_id"));
  const apiHash = settings.get("tg_api_hash").trim();
  if (!apiId || !apiHash) throw new Error("Avval API ID va API hash ni kiriting (my.telegram.org → API development tools).");
  return { apiId, apiHash };
}

function newClient(session = "") {
  const { apiId, apiHash } = credentials();
  const client = new TelegramClient(new StringSession(session), apiId, apiHash, {
    connectionRetries: 5,
    deviceModel: "AI Agent",
    appVersion: "1.0",
    systemVersion: "Linux",
    baseLogger: new Logger(LogLevel.ERROR),
  });
  client.setLogLevel("error");
  return client;
}

/** Telegram xatolarini o'zbekchaga. */
function explain(e) {
  const m = e?.errorMessage || e?.message || String(e);
  if (/PHONE_NUMBER_INVALID/.test(m)) return "Telefon raqami noto'g'ri. Xalqaro formatda kiriting: +998901234567";
  if (/PHONE_CODE_INVALID/.test(m)) return "Kod noto'g'ri. Telegram'dagi kodni qayta tekshiring.";
  if (/PHONE_CODE_EXPIRED/.test(m)) return "Kod eskirgan. Qaytadan kod so'rang.";
  if (/PASSWORD_HASH_INVALID/.test(m)) return "2FA parol noto'g'ri.";
  if (/API_ID_INVALID/.test(m)) return "API ID yoki API hash noto'g'ri (my.telegram.org dan tekshiring).";
  if (/FLOOD_WAIT/.test(m)) return `Telegram cheklovi: ${e.seconds || "bir necha"} soniyadan keyin urinib ko'ring.`;
  if (/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|USER_DEACTIVATED/.test(m)) return "Sessiya bekor qilingan — qaytadan kiring.";
  return m;
}

const displayName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(" ") || (u?.username ? `@${u.username}` : "");

// ---------------------------------------------------------------- kirish
export const loginStep = () => (state.login ? { step: state.login.step, phone: state.login.phone, hint: state.login.hint } : null);

async function dropLogin() {
  const l = state.login;
  state.login = null;
  if (l?.client) await l.client.disconnect().catch(() => {});
}

export async function loginStart(phone) {
  phone = String(phone || "").replace(/[^\d+]/g, "");
  if (!/^\+?\d{9,15}$/.test(phone)) throw new Error("Telefon raqamini xalqaro formatda kiriting: +998901234567");
  if (!phone.startsWith("+")) phone = `+${phone}`;
  await dropLogin();
  const client = newClient();
  try {
    await client.connect();
    const { phoneCodeHash } = await client.sendCode(credentials(), phone);
    state.login = { client, phone, hash: phoneCodeHash, step: "code" };
  } catch (e) {
    await client.disconnect().catch(() => {});
    throw new Error(explain(e));
  }
}

async function finishLogin(client) {
  settings.set("tg_session", client.session.save());
  state.login = null;
  await client.disconnect().catch(() => {});
  await restart();
}

export async function loginCode(code) {
  const l = state.login;
  if (!l || l.step !== "code") throw new Error("Avval telefon raqamini kiriting.");
  code = String(code || "").replace(/\D/g, "");
  try {
    await l.client.invoke(new Api.auth.SignIn({ phoneNumber: l.phone, phoneCodeHash: l.hash, phoneCode: code }));
  } catch (e) {
    if (e?.errorMessage === "SESSION_PASSWORD_NEEDED") {
      const pw = await l.client.invoke(new Api.account.GetPassword()).catch(() => null);
      l.step = "password";
      l.hint = pw?.hint || "";
      return "password";
    }
    if (/PHONE_CODE_EXPIRED/.test(e?.errorMessage || "")) await dropLogin();
    throw new Error(explain(e));
  }
  await finishLogin(l.client);
  return "done";
}

export async function loginPassword(password) {
  const l = state.login;
  if (!l || l.step !== "password") throw new Error("Avval kodni kiriting.");
  let failure = null;
  try {
    await l.client.signInWithPassword(credentials(), {
      password: async () => String(password || ""),
      onError: async (e) => {
        failure = e;
        return true;
      },
    });
  } catch (e) {
    throw new Error(explain(failure || e));
  }
  await finishLogin(l.client);
}

export const loginCancel = () => dropLogin();

export async function logout() {
  await dropLogin();
  const client = state.client;
  await stop();
  if (client) {
    await client.connect().catch(() => {});
    await client.invoke(new Api.auth.LogOut()).catch(() => {});
    await client.disconnect().catch(() => {});
  }
  settings.set("tg_session", "");
  state.me = null;
}

// ---------------------------------------------------------------- avto-javob
function inHours() {
  const spec = settings.get("tg_user_hours").trim();
  const m = spec.match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
  if (!m) return true;
  const now = localNow();
  const cur = now.h * 60 + now.mi;
  const from = Number(m[1]) * 60 + Number(m[2]);
  const to = Number(m[3]) * 60 + Number(m[4]);
  return from <= to ? cur >= from && cur < to : cur >= from || cur < to;
}

function cooledDown(chatId) {
  const seconds = Number(settings.get("tg_user_cooldown")) || 0;
  const last = lastReply.get(chatId) || 0;
  return Date.now() - last >= Math.max(seconds * 1000, 1_500);
}

async function typeAndReply(message, text) {
  const client = state.client;
  try {
    await client.invoke(new Api.messages.SetTyping({ peer: message.peerId, action: new Api.SendMessageTypingAction() }));
  } catch {
    /* ahamiyatsiz */
  }
  await sleep(Math.min(2_500, 500 + text.length * 8)); // "yozmoqda..." — 0.5–2.5 soniya
  await message.reply({ message: text });
}

async function onMessage(event) {
  const message = event.message;
  if (!message || message.out || !message.message) return;
  const chatId = String(message.chatId);
  try {
    if (event.isPrivate) {
      if (!settings.getBool("tg_user_autoreply") || !inHours() || !cooledDown(chatId)) return;
      const sender = await message.getSender();
      if (!sender || sender.bot || sender.self || sender.support) return;
      if (sender.contact && !settings.getBool("tg_user_contacts")) return;
      const answer = await secretary.reply("tg_user", chatId, message.message, displayName(sender), {
        useAi: settings.getBool("tg_user_ai"),
      });
      if (!answer) return;
      lastReply.set(chatId, Date.now());
      await typeAndReply(message, answer);
      state.replied++;
    } else if (event.isGroup && settings.getBool("tg_user_groups_keywords")) {
      if (!cooledDown(chatId)) return;
      const hit = scripts.match(message.message, "tg_group");
      if (!hit || hit.mode !== "exact") return;
      scripts.countHit(hit.id);
      lastReply.set(chatId, Date.now());
      await typeAndReply(message, hit.body);
      state.replied++;
    }
  } catch (e) {
    if (e?.seconds) lastReply.set(chatId, Date.now() + e.seconds * 1000);
    console.error("Userbot javob xatosi:", explain(e));
  }
}

// ---------------------------------------------------------------- ishga tushirish
export function status() {
  return {
    status: state.status,
    error: state.error,
    me: state.me,
    replied: state.replied,
    configured: Boolean(settings.get("tg_api_id") && settings.get("tg_api_hash")),
    hasSession: Boolean(settings.get("tg_session")),
    login: loginStep(),
  };
}

export async function stop() {
  const client = state.client;
  state.client = null;
  state.status = "off";
  if (client) await client.disconnect().catch(() => {});
}

export async function start() {
  if (!settings.get("tg_session")) return;
  await stop();
  state.status = "connecting";
  state.error = "";
  try {
    const client = newClient(settings.get("tg_session"));
    await client.connect();
    if (!(await client.checkAuthorization())) throw new Error("AUTH_KEY_UNREGISTERED");
    const me = await client.getMe();
    state.me = { name: displayName(me), username: me.username || "", phone: me.phone ? `+${me.phone}` : "" };
    await client.getDialogs({ limit: 200 }).catch(() => {}); // id'lar keshi uchun
    client.addEventHandler(onMessage, new NewMessage({ incoming: true }));
    state.client = client;
    state.status = "online";
    console.log(`Telegram akkaunt ulandi: ${state.me.name}`);
  } catch (e) {
    state.status = "error";
    state.error = explain(e);
    console.error("Telegram akkaunt xatosi:", state.error);
  }
}

export async function restart() {
  await start();
  if (!timer) timer = setInterval(() => tick().catch((e) => console.error("Avto-xabar xatosi:", e)), 30_000);
}

export async function shutdown() {
  clearInterval(timer);
  timer = null;
  await dropLogin();
  await stop();
}

/** Panel uchun: oxirgi suhbatlar (avto-xabar qabul qiluvchisini tanlash). */
export async function dialogs(limit = 80) {
  if (!state.client) return [];
  const list = await state.client.getDialogs({ limit });
  return list
    .filter((d) => !d.entity?.bot)
    .map((d) => ({
      id: String(d.id),
      title: d.title || d.name || String(d.id),
      type: d.isChannel && !d.isGroup ? "kanal" : d.isGroup ? "guruh" : "shaxsiy",
      username: d.entity?.username || "",
    }));
}

// ---------------------------------------------------------------- rejali xabarlar
const partsFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: TIMEZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
function localNow(date = new Date()) {
  const p = Object.fromEntries(partsFmt.formatToParts(date).map((x) => [x.type, Number(x.value)]));
  const weekday = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() || 7; // 1 = Dushanba … 7 = Yakshanba
  return { y: p.year, mo: p.month, d: p.day, h: p.hour, mi: p.minute, weekday };
}

/** Xabar hozir yuborilishi kerakmi. */
export function isDue(row, now = new Date()) {
  if (!row.enabled) return false;
  const since = new Date(row.last_run || row.created_at);
  if (row.kind === "once") return !row.last_run && row.run_at && new Date(row.run_at) <= now;
  const m = String(row.time).match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return false;
  const t = localNow(now);
  if (row.kind === "weekly" && !String(row.weekdays).split(",").map(Number).includes(t.weekday)) return false;
  const at = zonedToDate(t.y, t.mo, t.d, Number(m[1]), Number(m[2]));
  if (!at || at > now || at <= since) return false;
  return now - at < 6 * 3_600_000; // juda kechikkan bo'lsa (server o'chiq bo'lgan) o'tkazib yuboriladi
}

/** Keyingi yuborilish vaqti (panelda ko'rsatish uchun). */
export function nextRun(row, now = new Date()) {
  if (!row.enabled) return null;
  if (row.kind === "once") return row.last_run ? null : row.run_at ? new Date(row.run_at) : null;
  const m = String(row.time).match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  for (let i = 0; i < 8; i++) {
    const t = localNow(new Date(now.getTime() + i * 86_400_000));
    if (row.kind === "weekly" && !String(row.weekdays).split(",").map(Number).includes(t.weekday)) continue;
    const at = zonedToDate(t.y, t.mo, t.d, Number(m[1]), Number(m[2]));
    if (at && at > now) return at;
  }
  return null;
}

function resolvePeer(chat) {
  chat = String(chat).trim();
  return /^-?\d+$/.test(chat) ? Number(chat) : chat.replace(/^https?:\/\/t\.me\//, "").replace(/^@?/, "@");
}

export async function sendAuto(row, { test = false } = {}) {
  if (!state.client) throw new Error("Telegram akkaunt ulanmagan — «Telegram akkaunt» bo'limida kiring.");
  const now = db.nowIso();
  if (test) {
    // Sinov yuborish jadvalga ta'sir qilmaydi
    try {
      await state.client.sendMessage(resolvePeer(row.chat), { message: row.text });
      db.run("UPDATE auto_messages SET last_result='ok', sent_count=sent_count+1 WHERE id=?", row.id);
      return;
    } catch (e) {
      throw new Error(explain(e));
    }
  }
  try {
    await state.client.sendMessage(resolvePeer(row.chat), { message: row.text });
    db.run(
      "UPDATE auto_messages SET last_run=?, last_result='ok', sent_count=sent_count+1, enabled=CASE WHEN kind='once' THEN 0 ELSE enabled END WHERE id=?",
      now, row.id,
    );
  } catch (e) {
    const msg = explain(e);
    db.run("UPDATE auto_messages SET last_run=?, last_result=?, enabled=CASE WHEN kind='once' THEN 0 ELSE enabled END WHERE id=?", now, msg.slice(0, 200), row.id);
    throw new Error(msg);
  }
}

async function tick() {
  if (state.status !== "online") return;
  const now = new Date();
  for (const row of db.all("SELECT * FROM auto_messages WHERE enabled=1")) {
    if (!isDue(row, now)) continue;
    await sendAuto(row).catch((e) => console.error(`Avto-xabar #${row.id}:`, e.message));
    await sleep(2_000);
  }
}
