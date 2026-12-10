// Bot uchun umumiy narsalar: holatlar (FSM), tugmalar, yordamchilar.
import fs from "node:fs";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

import { InlineKeyboard, Keyboard } from "grammy";

import { AGENTS, HANDOFFS } from "../agents/registry.js";
import * as users from "../users.js";

// ---------- holatlar (xotirada; dastur qayta yonsa joriy qadam boshidan boshlanadi) ----------
const states = new Map();

export function fsmMiddleware(ctx, next) {
  const id = ctx.from?.id;
  if (!id) return next();
  if (!states.has(id)) states.set(id, { state: null, data: {} });
  const entry = states.get(id);
  ctx.fsm = {
    get state() {
      return entry.state;
    },
    get data() {
      return entry.data;
    },
    set(state, data = {}) {
      entry.state = state;
      entry.data = { ...entry.data, ...data };
    },
    update(data) {
      Object.assign(entry.data, data);
    },
    clear(keep = {}) {
      entry.state = null;
      entry.data = { ...keep };
    },
  };
  return next();
}

export const inState = (...names) => (ctx) => Boolean(ctx.fsm && names.includes(ctx.fsm.state));

// ---------- tugmalar ----------
export const BTN = {
  secretary: "🤖 Sekretar",
  publish: "📤 Kontent joylash",
  status: "⚙️ Holat",
  menu: "🏠 Menyu",
  reset: "♻️ Yangi suhbat",
  montage: "🎬 Montaj qilish",
  clearClips: "🗑 Kliplarni tozalash",
  animate: "✨ Animatsion video",
};

export const MENU_BUTTONS = new Set([BTN.secretary, BTN.publish, BTN.status, BTN.menu, ...Object.values(AGENTS).map((a) => a.button)]);

export function mainMenu(isAdmin) {
  const a = AGENTS;
  const kb = new Keyboard()
    .text(a.consultant.button).text(a.scenarist.button).row()
    .text(a.writer.button).text(a.editor.button).row();
  if (isAdmin) kb.text(BTN.secretary);
  kb.text(BTN.publish).row().text(BTN.status);
  return kb.resized();
}

export function agentMenu(agentKey) {
  const kb = new Keyboard();
  if (agentKey === "editor") kb.text(BTN.montage).text(BTN.animate).row().text(BTN.clearClips);
  return kb.text(BTN.reset).text(BTN.menu).resized();
}

export function handoffKeyboard(agentKey) {
  const targets = HANDOFFS[agentKey] || [];
  if (!targets.length) return undefined;
  const kb = new InlineKeyboard();
  for (const target of targets) {
    if (target === "publish") kb.text("📤 Navbatga qo'shish", `handoff:publish:${agentKey}`);
    else kb.text(`➡️ ${AGENTS[target].emoji} ${AGENTS[target].title}ga`, `handoff:${target}:${agentKey}`);
  }
  return kb;
}

// ---------- ruxsat filtrlari ----------
export const isAllowed = (ctx) => Boolean(ctx.from && users.isAllowed(ctx.from.id));
export const isAdmin = (ctx) => Boolean(ctx.from && users.isAdmin(ctx.from.id));

// ---------- yordamchilar ----------
/** Uzoq amal davomida "yozmoqda..." ko'rsatib turadi. */
export async function withChatAction(ctx, action, fn) {
  const send = () => ctx.api.sendChatAction(ctx.chat.id, action).catch(() => {});
  send();
  const timer = setInterval(send, 4500);
  try {
    return await fn();
  } finally {
    clearInterval(timer);
  }
}

export const MAX_TG_DOWNLOAD = 20 * 1024 * 1024; // Bot API yuklab olish chegarasi
export const MAX_TG_UPLOAD = 50 * 1024 * 1024;

/** Telegramdagi faylni diskka yuklab oladi. */
export async function downloadFile(ctx, fileId, dest) {
  const file = await ctx.api.getFile(fileId);
  const url = `https://api.telegram.org/file/bot${ctx.api.token}/${file.file_path}`;
  const resp = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!resp.ok || !resp.body) throw new Error(`Faylni yuklab bo'lmadi (${resp.status})`);
  await pipeline(Readable.fromWeb(resp.body), fs.createWriteStream(dest));
  return dest;
}
