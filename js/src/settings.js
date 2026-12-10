// Ulanish sozlamalari: DB da saqlanadi, paneldan o'zgartiriladi. Qiymat topish tartibi: DB -> .env -> default.
import * as db from "./db.js";

export const DEFAULT_SECRETARY_PROMPT = [
  "Biz — [Kompaniya nomi]. Xizmatlarimiz: ...",
  "Narxlar: ...",
  "Ish vaqti: Du-Sha 9:00-18:00",
  "Manzil: ...",
  "Telefon: +998 ...",
  "Buyurtma berish uchun: ism va telefon raqamini so'rang.",
].join("\n");

/** Panelda ko'rsatiladigan maydonlar. group — kartochka, section — panel bo'limi. */
export const FIELDS = [
  // Telegram bot
  { key: "bot_token", label: "Bot tokeni (@BotFather)", group: "telegram_bot", secret: true, env: "BOT_TOKEN",
    help: "Saqlanganda token tekshiriladi va bot yangi token bilan qayta ishga tushadi" },
  // Claude
  { key: "claude_backend", label: "Ulanish usuli", group: "claude", type: "select", default: "subscription",
    options: [["subscription", "Claude akkaunti (Pro/Max obuna)"], ["api", "API kaliti"]] },
  { key: "claude_oauth_token", label: "Claude token", group: "claude", secret: true,
    env: "CLAUDE_CODE_OAUTH_TOKEN", showIf: "subscription",
    help: "«Claude bilan kirish» dan keyin o'zi to'ldiriladi. Qo'lda kiritish shart emas." },
  { key: "claude_cli_model", label: "Model (obuna)", group: "claude", default: "sonnet", showIf: "subscription",
    help: "sonnet — tez va limitni kam sarflaydi, opus — eng kuchli" },
  { key: "anthropic_api_key", label: "Anthropic API kaliti", group: "claude", secret: true, env: "ANTHROPIC_API_KEY",
    showIf: "api" },
  { key: "claude_model", label: "Model (API)", group: "claude", default: "claude-opus-5-5", showIf: "api",
    help: "claude-opus-5-5 — eng kuchli, claude-sonnet-5-5 — tezroq va arzonroq" },
  { key: "claude_effort", label: "Fikrlash darajasi (API)", group: "claude", type: "select", default: "medium",
    showIf: "api", options: [["low", "Past — tez"], ["medium", "O'rta"], ["high", "Yuqori — puxta"]] },
  // OpenAI
  { key: "openai_api_key", label: "OpenAI API kaliti", group: "openai", secret: true, env: "OPENAI_API_KEY" },
  { key: "openai_model", label: "Model", group: "openai", default: "gpt-4.1-mini" },
  // Video: diktor va animatsiya (OpenAI kaliti ishlatiladi)
  { key: "video_voice", label: "Diktor ovozi", group: "video", type: "select", default: "ash",
    options: [["ash", "Ash — erkak, yumshoq"], ["onyx", "Onyx — erkak, past"], ["echo", "Echo — erkak"],
      ["ballad", "Ballad — erkak, ifodali"], ["verse", "Verse — erkak, jonli"], ["coral", "Coral — ayol, iliq"],
      ["nova", "Nova — ayol, jonli"], ["shimmer", "Shimmer — ayol"], ["sage", "Sage — ayol, sokin"],
      ["alloy", "Alloy — neytral"], ["fable", "Fable — hikoyachi"]] },
  { key: "video_voice_style", label: "Diktor uslubi", group: "video",
    default: "O'zbek tilida aniq, jonli va ishonchli diktor ovozida gapir. Shoshilmasdan, ifodali.",
    help: "Ovoz qanday ohangda gapirishi (faqat gpt-4o-mini-tts modelida ishlaydi)" },
  { key: "video_tts_model", label: "Ovoz modeli", group: "video", default: "gpt-4o-mini-tts" },
  { key: "video_style", label: "Animatsiya uslubi", group: "video",
    default: "modern 3D animated cartoon style, vibrant colors, soft cinematic lighting, high detail",
    help: "Barcha sahnalar shu uslubda chiziladi (inglizcha yozgan ma'qul)" },
  { key: "video_image_model", label: "Rasm modeli", group: "video", default: "gpt-image-1" },
  { key: "video_image_quality", label: "Rasm sifati", group: "video", type: "select", default: "medium",
    options: [["low", "Past — tez va arzon"], ["medium", "O'rta"], ["high", "Yuqori — qimmatroq"]],
    help: "Bitta video 4-8 ta rasm. O'rta sifatda taxminan $0.3-0.6" },
  // Instagram
  { key: "ig_user_id", label: "Instagram akkaunt ID (IG user id)", group: "instagram" },
  { key: "ig_access_token", label: "Access token", group: "instagram", secret: true },
  { key: "ig_app_secret", label: "Meta App Secret (webhook imzosi)", group: "instagram", secret: true,
    help: "Majburiy: usiz webhook xabarlari rad etiladi" },
  { key: "ig_verify_token", label: "Webhook verify token", group: "instagram", default: "ai_agent_verify" },
  { key: "ig_api_version", label: "Graph API versiyasi", group: "instagram", default: "v21.0" },
  // Telegram kanal
  { key: "tg_channel_id", label: "Kanal (@kanal yoki -100...)", group: "telegram_channel",
    help: "Bot kanalga admin qilib qo'shilgan bo'lishi kerak" },
  // Sekretar (sekretar bo'limida ko'rsatiladi)
  { key: "secretary_prompt", label: "Biznes haqida ma'lumot", group: "secretary", type: "textarea",
    default: DEFAULT_SECRETARY_PROMPT },
  { key: "sec_ig_dm", label: "Instagram direct", group: "secretary", type: "bool", default: "1" },
  { key: "sec_ig_comments", label: "Instagram kommentlar", group: "secretary", type: "bool", default: "1" },
  { key: "sec_tg_groups", label: "Telegram guruhlar", group: "secretary", type: "bool", default: "1" },
  { key: "sec_tg_business", label: "Telegram direct (Business)", group: "secretary", type: "bool", default: "1" },
  { key: "sec_group_mode", label: "Guruhda qachon javob beradi", group: "secretary", type: "select", default: "mention",
    options: [["mention", "Faqat botni belgilaganda yoki javob qaytarganda"], ["all", "Barcha xabarlarga"]] },
];

export const GROUPS = {
  telegram_bot: { title: "Telegram bot", icon: "send", test: "bot" },
  claude: { title: "Claude — agentlar", icon: "sparkle", test: "claude" },
  openai: { title: "OpenAI — sekretar", icon: "chat", test: "openai" },
  video: { title: "Video — diktor va animatsiya", icon: "video", test: "video" },
  instagram: { title: "Instagram", icon: "camera", test: "instagram" },
  telegram_channel: { title: "Telegram kanal", icon: "megaphone", test: "telegram" },
};

export const FIELD_MAP = Object.fromEntries(FIELDS.map((f) => [f.key, f]));
const cache = new Map();

export function load() {
  cache.clear();
  for (const row of db.all("SELECT key, value FROM settings")) cache.set(row.key, row.value);
}

export function get(key) {
  const value = cache.get(key) ?? "";
  if (value !== "") return value;
  const field = FIELD_MAP[key] ?? {};
  if (field.env && process.env[field.env]) return process.env[field.env].trim();
  return field.default ?? "";
}

export const getBool = (key) => ["1", "true", "yes", "on"].includes(get(key));
export const isSet = (key) => Boolean(get(key));

export function set(key, value) {
  db.run(
    "INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    key,
    String(value),
  );
  cache.set(key, String(value));
}
