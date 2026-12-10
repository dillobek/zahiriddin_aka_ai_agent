// .env sozlamalari va papkalar
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const BASE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const envFile = path.join(BASE_DIR, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const env = (name, def = "") => (process.env[name] ?? def).trim();

const parseIds = (value) =>
  new Set(
    value
      .split(",")
      .map((x) => x.trim())
      .filter((x) => /^-?\d+$/.test(x))
      .map(Number),
  );

export const ADMIN_IDS = parseIds(env("ADMIN_IDS"));
export const ADMIN_PANEL_PASSWORD = env("ADMIN_PANEL_PASSWORD");
export const HOST = env("HOST", "0.0.0.0");
export const PORT = Number(env("PORT", "8000")) || 8000;
export const PUBLIC_BASE_URL = env("PUBLIC_BASE_URL").replace(/\/+$/, "");
export const TIMEZONE = env("TIMEZONE", "Asia/Tashkent");
export const FFMPEG_PATH = env("FFMPEG_PATH") || "ffmpeg";
export const FFPROBE_PATH = env("FFPROBE_PATH") || "ffprobe";

export const DATA_DIR = env("DATA_DIR") ? path.resolve(env("DATA_DIR")) : path.join(BASE_DIR, "data");
export const DB_PATH = path.join(DATA_DIR, "app.db");
export const UPLOADS_DIR = path.join(DATA_DIR, "uploads");
export const POSTS_MEDIA_DIR = path.join(UPLOADS_DIR, "posts");
export const MONTAGE_DIR = path.join(UPLOADS_DIR, "montage");
export const CLAUDE_WORKSPACE = path.join(DATA_DIR, "claude_workspace");
export const BRAND_DIR = path.join(DATA_DIR, "brand"); // logo va fon musiqasi

for (const dir of [DATA_DIR, UPLOADS_DIR, POSTS_MEDIA_DIR, MONTAGE_DIR, CLAUDE_WORKSPACE, BRAND_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const INSECURE_KEYS = new Set(["", "change-me", "dev-secret-change-me", "change-this-to-a-long-random-string"]);

/** Sessiya kaliti: .env dagi SECRET_KEY, bo'lmasa data/secret_key faylida saqlangan tasodifiy kalit. */
function secretKey() {
  const key = env("SECRET_KEY");
  if (!INSECURE_KEYS.has(key)) return key;
  const file = path.join(DATA_DIR, "secret_key");
  if (fs.existsSync(file)) {
    const saved = fs.readFileSync(file, "utf8").trim();
    if (saved) return saved;
  }
  const generated = crypto.randomBytes(48).toString("base64url");
  fs.writeFileSync(file, generated, { encoding: "utf8", mode: 0o600 });
  return generated;
}

export const SECRET_KEY = secretKey();

export function adminPanelUrl() {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  const host = HOST === "0.0.0.0" || HOST === "::" ? "localhost" : HOST;
  return `http://${host}:${PORT}`;
}
