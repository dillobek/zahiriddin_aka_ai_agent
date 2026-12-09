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
  "Claude akkauntiga kirilmagan. Panel → Ulanishlar → «Claude bilan kirish» ni bosing.";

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
      `Claude Code o'rnatilmagan. Serverda bajaring: ${INSTALL_HINT}, so'ng panelda «Claude bilan kirish» ni bosing.`,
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

// ---------------------------------------------------------------------------
// Panel orqali kirish (ekransiz server uchun):
//   1. Serverda `claude setup-token` psevdo-terminalda ishga tushadi va kirish havolasini chiqaradi.
//   2. Admin havolani o'z brauzerida ochadi, Claude Pro/Max akkaunti bilan kirib tasdiqlaydi.
//   3. Claude ko'rsatgan kodni panelga kiritadi — CLI uzoq muddatli token beradi, u saqlanadi.
// ---------------------------------------------------------------------------
const LOGIN_TTL_MS = 15 * 60_000;
const ANSI = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g;
const URL_RE = /https:\/\/[^\s"'<>\x07\x1b]*oauth[^\s"'<>\x07\x1b]*/i;
const TOKEN_RE = /sk-ant-oat\d*-[A-Za-z0-9_-]{20,}/;

let login = null; // { proc, out, url, timer, exited }

/** Panel orqali kirish shu serverda ishlaydimi (psevdo-terminal uchun `script` buyrug'i kerak). */
export const panelLoginSupported = () => !isWin && Boolean(scriptPath());
const scriptPath = () => which("script") || ["/usr/bin/script", "/bin/script"].find(isFile) || null;

const cleanOut = () => (login ? login.out.replace(ANSI, "").replace(/\r/g, "") : "");

function waitFor(test, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      const v = test();
      if (v || !login || login.exited || Date.now() - started > timeoutMs) return resolve(v || null);
      setTimeout(tick, 250);
    };
    tick();
  });
}

export function cancelLogin() {
  if (!login) return;
  clearTimeout(login.timer);
  if (!login.exited) login.proc.kill("SIGTERM");
  login = null;
}

/** Joriy kirish jarayonining havolasi (yo'q bo'lsa null). */
export const loginUrl = () => (login && !login.exited ? login.url : null);

/** `claude setup-token` ni boshlaydi va kirish havolasini qaytaradi. */
export async function startLogin() {
  const exe = executable();
  if (!exe) throw new ConfigError(`Claude Code o'rnatilmagan. Serverda bajaring: ${INSTALL_HINT}`);
  if (!panelLoginSupported()) {
    throw new ConfigError("Bu tizimda panel orqali kirish ishlamaydi (`script` buyrug'i yo'q). `sudo apt install bsdutils` ni bajaring.");
  }
  cancelLogin();
  const env = cliEnv();
  delete env.CLAUDE_CODE_OAUTH_TOKEN; // yangi kirish
  env.TERM = "xterm-256color";
  env.BROWSER = "true"; // serverda brauzer ochishga urinmasin — havolani panel ko'rsatadi
  // Keng terminal: havola va token bir qatorda chiqishi uchun
  const quoted = `'${exe.replace(/'/g, "'\\''")}'`;
  const shellCmd = `stty cols 4000 rows 50 2>/dev/null; exec ${quoted} setup-token`;
  const args = process.platform === "darwin" ? ["-q", "/dev/null", "sh", "-c", shellCmd] : ["-qfec", shellCmd, "/dev/null"];
  const proc = spawn(scriptPath(), args, { cwd: CLAUDE_WORKSPACE, env, stdio: ["pipe", "pipe", "pipe"] });
  const session = { proc, out: "", url: null, exited: false };
  session.timer = setTimeout(() => login === session && cancelLogin(), LOGIN_TTL_MS);
  login = session;
  proc.stdout.on("data", (d) => (session.out = (session.out + d).slice(-200_000)));
  proc.stderr.on("data", (d) => (session.out = (session.out + d).slice(-200_000)));
  proc.on("error", () => (session.exited = true));
  proc.on("close", () => (session.exited = true));

  const url = await waitFor(() => cleanOut().match(URL_RE)?.[0], 30_000);
  if (!url) {
    const tail = cleanOut().trim().slice(-300);
    cancelLogin();
    throw new Error(`Kirish havolasi olinmadi.${tail ? ` Claude Code: ${tail}` : ""}`);
  }
  session.url = url;
  return url;
}

/** Brauzerda ko'rsatilgan kodni yuboradi va tokenni qaytaradi. */
export async function submitCode(code) {
  if (!login || login.exited) throw new ConfigError("Kirish jarayoni tugagan. «Claude bilan kirish» ni qaytadan bosing.");
  const clean = String(code).trim().replace(/\s+/g, "");
  if (!clean) throw new ConfigError("Kodni kiriting.");
  const before = cleanOut().length;
  login.proc.stdin.write(clean);
  await new Promise((r) => setTimeout(r, 400));
  login.proc.stdin.write("\r");
  const token = await waitFor(() => cleanOut().match(TOKEN_RE)?.[0], 90_000);
  if (!token) {
    const tail = cleanOut().slice(before).trim().slice(-300);
    const alive = login && !login.exited;
    if (!alive) cancelLogin();
    throw new Error(
      alive
        ? `Token olinmadi. Kod to'g'ri nusxalanganini tekshiring.${tail ? ` (${tail})` : ""}`
        : `Kirish muvaffaqiyatsiz tugadi.${tail ? ` Claude Code: ${tail}` : ""} «Claude bilan kirish» ni qaytadan bosing.`,
    );
  }
  cancelLogin();
  return token;
}

/** Shu kompyuterda brauzerda Claude akkauntiga kirish oynasini ochadi. */
export function openLogin() {
  const exe = executable();
  if (!exe) throw new ConfigError(`Claude Code o'rnatilmagan. Buyruq: ${INSTALL_HINT}`);
  if (!hasDisplay()) {
    throw new ConfigError(
      "Serverda `script` buyrug'i topilmadi, shuning uchun paneldan kirib bo'lmaydi. Serverda bajaring: " +
        "`sudo apt install -y bsdutils`, so'ng «Claude bilan kirish» ni qayta bosing.",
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
