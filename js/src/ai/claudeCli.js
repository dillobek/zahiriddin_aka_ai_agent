// Claude akkaunti (Pro/Max obuna) orqali ishlash — rasmiy Claude Code CLI, headless rejim.
// Kirishning ikki yo'li:
//   1. Token (server uchun): istalgan kompyuterda `claude setup-token`, token panelga kiritiladi
//      va CLI ga CLAUDE_CODE_OAUTH_TOKEN orqali beriladi.
//   2. «Claude bilan kirish» (dastur shu kompyuterda ishlasa): `claude auth login` brauzer ochadi.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { CLAUDE_WORKSPACE } from "../config.js";
import * as settings from "../settings.js";
import { ConfigError } from "./errors.js";

const TIMEOUT_MS = 300_000;
const MAX_PARALLEL = 2; // obuna limitlarini tejash uchun
const isWin = process.platform === "win32";

export const INSTALL_HINT = isWin
  ? "PowerShell'da: irm https://claude.ai/install.ps1 | iex"
  : "terminalda: curl -fsSL https://claude.ai/install.sh | bash";

export const LOGIN_HINT =
  "Claude akkauntiga kirilmagan. Panelga «Claude token» ni kiriting (istalgan kompyuterda " +
  "`claude setup-token` buyrug'i beradi) yoki «Claude bilan kirish» ni bosing.";

/** Login sahifasini ochish uchun shu kompyuterda brauzer bormi (Linux serverlarda odatda yo'q). */
export const hasDisplay = () =>
  isWin || process.platform === "darwin" || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);

const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

function which(name) {
  const exts = isWin ? (process.env.PATHEXT || ".EXE;.CMD").split(";") : [""];
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    for (const ext of exts) {
      const candidate = path.join(dir, name + ext.toLowerCase());
      if (isFile(candidate)) return candidate;
    }
  }
  return null;
}

/** Claude desktop ilovasi ichidagi Claude Code (Windows, alohida o'rnatilmagan bo'lsa). */
function desktopBundled() {
  const base = process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Claude-Data");
  if (!base || !fs.existsSync(base)) return null;
  const found = [];
  for (const profile of fs.readdirSync(base)) {
    const codeDir = path.join(base, profile, "claude-code");
    if (!fs.existsSync(codeDir)) continue;
    for (const version of fs.readdirSync(codeDir)) {
      const vDir = path.join(codeDir, version);
      if (!fs.statSync(vDir).isDirectory()) continue;
      for (const hash of fs.readdirSync(vDir)) {
        const exe = path.join(vDir, hash, "claude.exe");
        if (isFile(exe)) found.push({ exe, key: version.split(".").map(Number) });
      }
    }
  }
  found.sort((a, b) => {
    for (let i = 0; i < Math.max(a.key.length, b.key.length); i++) {
      const d = (b.key[i] || 0) - (a.key[i] || 0);
      if (d) return d;
    }
    return 0;
  });
  return found[0]?.exe ?? null;
}

export function executable() {
  const custom = process.env.CLAUDE_CLI_PATH;
  if (custom && isFile(custom)) return custom;
  // Rasmiy o'rnatuvchi joyi (PATH hali yangilanmagan bo'lishi mumkin)
  const home = os.homedir();
  for (const c of [path.join(home, ".local", "bin", "claude.exe"), path.join(home, ".local", "bin", "claude")]) {
    if (isFile(c)) return c;
  }
  return which("claude") || desktopBundled();
}

function cliEnv() {
  const env = { ...process.env };
  // API kalit bo'lsa CLI uni ishlatib yuboradi — obuna orqali ishlashi uchun olib tashlaymiz
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  const token = settings.get("claude_oauth_token");
  if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
  return env;
}

function buildPrompt(system, messages) {
  const parts = [`<instructions>\n${system}\n</instructions>\n`];
  if (messages.length > 1) {
    parts.push("<conversation_history>");
    for (const m of messages.slice(0, -1)) {
      const tag = m.role === "user" ? "user" : "assistant";
      parts.push(`<${tag}>\n${m.content}\n</${tag}>`);
    }
    parts.push("</conversation_history>\n");
  }
  parts.push(`<current_message>\n${messages.at(-1).content}\n</current_message>\n`);
  parts.push(
    "Yuqoridagi ko'rsatmalarga amal qilib, current_message ga javob ber. " +
      "Faqat javob matnini yoz, fayl yaratma va hech qanday vositadan foydalanma.",
  );
  return parts.join("\n");
}

// Oddiy semafor: bir vaqtda MAX_PARALLEL tadan ko'p CLI jarayoni ishlamaydi
let active = 0;
const queue = [];
async function withSlot(fn) {
  if (active >= MAX_PARALLEL) await new Promise((resolve) => queue.push(resolve));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    queue.shift()?.();
  }
}

function runCli(exe, args, input) {
  return new Promise((resolve, reject) => {
    const proc = spawn(exe, args, { cwd: CLAUDE_WORKSPACE, env: cliEnv(), windowsHide: true });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error("Claude javob berishi juda uzoq davom etdi"));
    }, TIMEOUT_MS);
    proc.stdout.on("data", (d) => (out += d));
    proc.stderr.on("data", (d) => (err += d));
    proc.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`Claude Code ishga tushmadi: ${e.message}`));
    });
    proc.on("close", () => {
      clearTimeout(timer);
      resolve({ out, err });
    });
    proc.stdin.end(input, "utf8");
  });
}

const looksLikeAuth = (s) => /login|auth|api key|token|credential/i.test(s);

export async function ask(system, messages) {
  const exe = executable();
  if (!exe) {
    throw new ConfigError(
      `Claude Code o'rnatilmagan. O'rnating: ${INSTALL_HINT}, so'ng panelda Claude token kiriting ` +
        "yoki «Claude bilan kirish» ni bosing.",
    );
  }
  const args = ["-p", "--output-format", "json", "--max-turns", "1"];
  const model = settings.get("claude_cli_model");
  if (model) args.push("--model", model);

  const { out, err } = await withSlot(() => runCli(exe, args, buildPrompt(system, messages)));
  const text = out.trim();
  let data = null;
  try {
    data = text.includes("{") ? JSON.parse(text.slice(text.indexOf("{"))) : null;
  } catch {
    data = null;
  }
  if (!data) {
    const detail = (err || text).slice(-400);
    if (looksLikeAuth(detail)) throw new ConfigError(LOGIN_HINT);
    throw new Error(`Claude Code javobi tushunarsiz: ${detail}`);
  }
  const result = String(data.result ?? "").trim();
  if (data.is_error || (data.subtype && data.subtype !== "success")) {
    if (looksLikeAuth(result)) throw new ConfigError(LOGIN_HINT);
    if (/limit/i.test(result)) throw new Error(`Obuna limiti tugadi: ${result}`);
    throw new Error(`Claude Code xatosi: ${result || data.subtype}`);
  }
  return result;
}

/** Shu kompyuterda brauzerda Claude akkauntiga kirish oynasini ochadi. */
export function openLogin() {
  const exe = executable();
  if (!exe) throw new ConfigError(`Claude Code o'rnatilmagan. Buyruq: ${INSTALL_HINT}`);
  if (!hasDisplay()) {
    throw new ConfigError(
      "Bu server ekransiz — brauzer ochib bo'lmaydi. O'z kompyuteringizda `claude setup-token` ni " +
        "bajaring va chiqqan tokenni «Claude token» maydoniga kiritib saqlang.",
    );
  }
  if (isWin) {
    // Yangi konsol oynasida — natijani ko'rish mumkin
    spawn("cmd", ["/c", "start", "Claude login", "cmd", "/k", exe, "auth", "login"], {
      cwd: CLAUDE_WORKSPACE, env: cliEnv(), detached: true, stdio: "ignore", windowsHide: false,
    }).unref();
    return "Yangi oynada login boshlandi — brauzerda Claude akkauntingiz bilan kiring.";
  }
  spawn(exe, ["auth", "login"], { cwd: CLAUDE_WORKSPACE, env: cliEnv(), detached: true, stdio: "ignore" }).unref();
  return "Login boshlandi — shu kompyuterda brauzer ochiladi.";
}
