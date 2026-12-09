// Telegram botni ishga tushirish / to'xtatish / token almashganda dasturni o'chirmasdan qayta ishga tushirish
import { Bot, GrammyError } from "grammy";

import * as db from "../db.js";
import * as settings from "../settings.js";
import { setupBot } from "./setup.js";

const ALLOWED_UPDATES = ["message", "callback_query", "business_connection", "business_message"];

/** Tokenni tekshiradi, bot @username ini qaytaradi. Noto'g'ri bo'lsa Error. */
export async function checkToken(token) {
  if (!/^\d+:[\w-]{20,}$/.test(token)) throw new Error("Token formati noto'g'ri");
  try {
    const me = await new Bot(token).api.getMe();
    return me.username;
  } catch (e) {
    if (e instanceof GrammyError && e.error_code === 401) {
      throw new Error("Telegram tokenni qabul qilmadi (noto'g'ri yoki bekor qilingan)");
    }
    throw e;
  }
}

export class BotManager {
  bot = null;
  username = "";
  error = "";
  #lock = Promise.resolve();

  get running() {
    return Boolean(this.bot?.isRunning());
  }

  get api() {
    return this.running ? this.bot.api : null;
  }

  #serial(fn) {
    const next = this.#lock.then(fn, fn);
    this.#lock = next.catch(() => {});
    return next;
  }

  start = () => this.#serial(() => this.#start());
  stop = () => this.#serial(() => this.#stop());
  restart = () => this.#serial(async () => {
    await this.#stop();
    await this.#start();
  });

  async #start() {
    const token = settings.get("bot_token");
    if (!token) {
      this.error = "Bot tokeni kiritilmagan";
      console.warn("Bot tokeni yo'q — panelda kiriting");
      return;
    }
    const bot = new Bot(token);
    try {
      await bot.init();
    } catch (e) {
      this.error = `Bot ishga tushmadi: ${e.message}`;
      console.error(this.error);
      return;
    }
    setupBot(bot);
    this.bot = bot;
    this.username = bot.botInfo.username;
    this.error = "";
    bot
      .start({ allowed_updates: ALLOWED_UPDATES, onStart: () => console.log(`Bot ishga tushdi: @${this.username}`) })
      .catch((e) => {
        this.error = `Bot to'xtadi: ${e.message}`;
        console.error(this.error);
        db.logEvent("error", this.error);
      });
    // start() polling boshlanguncha kutamiz
    for (let i = 0; i < 50 && !bot.isRunning(); i++) await new Promise((r) => setTimeout(r, 100));
    db.logEvent("system", `Bot ishga tushdi: @${this.username}`);
  }

  async #stop() {
    if (this.bot) {
      await this.bot.stop().catch(() => {});
      this.bot = null;
    }
  }
}
