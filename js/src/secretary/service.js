// Sekretar: mijozlarga OpenAI orqali avtomatik javob beradi.
import { ConfigError } from "../ai/errors.js";
import * as openai from "../ai/openai.js";
import * as db from "../db.js";
import * as settings from "../settings.js";
import * as scripts from "./scripts.js";

const HISTORY_LIMIT = 12;

export const PLATFORM_NAMES = {
  ig_dm: "Instagram direct",
  ig_comment: "Instagram komment",
  tg_group: "Telegram guruh",
  tg_business: "Telegram direct",
  tg_user: "Telegram akkaunt",
  test: "Sinov",
};

const BASE_RULES =
  "Sen kompaniyaning onlayn sekretari (administrator)san. Mijozlarga xushmuomala, qisqa va aniq javob ber. " +
  "Mijoz qaysi tilda yozsa (o'zbek, rus, ingliz), o'sha tilda javob ber. " +
  "Faqat quyidagi biznes ma'lumotiga tayan. Bilmagan narsangni o'ylab topma — " +
  "'Bu bo'yicha menejerimiz tez orada siz bilan bog'lanadi' de. " +
  "Javob odatda 1-4 gapdan oshmasin. Markdown ishlatma. O'zingni sun'iy intellekt deb tanishtirma, " +
  "lekin to'g'ridan-to'g'ri so'rashsa, yolg'on gapirma.";

const COMMENT_RULES =
  "\n\nBu ochiq izohga (kommentga) javob: juda qisqa yoz (1-2 gap), narx yoki shaxsiy ma'lumotlarni " +
  "batafsil yozma, batafsil ma'lumot uchun directga yozishni taklif qil.";

function system(platform, focus) {
  let text = `${BASE_RULES}\n\nBiznes haqida ma'lumot:\n${settings.get("secretary_prompt")}`;
  const topicScripts = scripts.aiContext(platform);
  if (topicScripts) {
    text += "\n\nMavzu scriptlari — mijoz shu mavzularda yozsa, tegishli scriptga aniq amal qil:\n" + topicScripts;
  }
  if (focus) text += `\n\nBu xabar «${focus.title}» mavzusiga tegishli — shu scriptga amal qil.`;
  if (platform === "ig_comment") text += COMMENT_RULES;
  return text;
}

function remember(platform, chatId, userName, userContent, answer) {
  const now = db.nowIso();
  const insert =
    "INSERT INTO secretary_history(platform, chat_id, user_name, role, content, created_at) VALUES(?,?,?,?,?,?)";
  db.run(insert, platform, chatId, userName || "", "user", userContent, now);
  db.run(insert, platform, chatId, userName || "", "assistant", answer, now);
}

/**
 * Mijoz xabariga javob. Sozlanmagan yoki xato bo'lsa null.
 * Avval kalit so'z bo'yicha tayyor script ("exact") tekshiriladi — u AI siz ham ishlaydi.
 * useAi=false bo'lsa faqat scriptlar ishlaydi.
 */
export async function reply(platform, chatId, text, userName = "", { useAi = true } = {}) {
  text = (text || "").trim();
  if (!text) return null;
  const hit = scripts.match(text, platform);
  const userLine = userName ? `[${userName}]: ${text}` : text;
  if (hit?.mode === "exact") {
    scripts.countHit(hit.id);
    remember(platform, chatId, userName, userLine, hit.body);
    return hit.body;
  }
  if (!useAi) return null;
  if (hit) scripts.countHit(hit.id);
  const rows = db
    .all(
      "SELECT role, content FROM secretary_history WHERE platform=? AND chat_id=? ORDER BY id DESC LIMIT ?",
      platform, chatId, HISTORY_LIMIT,
    )
    .reverse();
  const userContent = userName ? `[${userName}]: ${text}` : text;
  const messages = [
    { role: "system", content: system(platform, hit) },
    ...rows.map((r) => ({ role: r.role, content: r.content })),
    { role: "user", content: userContent },
  ];
  let answer;
  try {
    answer = await openai.chat(messages);
  } catch (error) {
    if (error instanceof ConfigError) console.warn("Sekretar ishlamadi:", error.message);
    else console.error("OpenAI xatosi:", error);
    db.logEvent("error", `Sekretar (${PLATFORM_NAMES[platform] || platform}): ${error.message}`);
    return null;
  }
  if (!answer) return null;
  remember(platform, chatId, userName, userContent, answer);
  return answer;
}

export function statsSince(iso) {
  const rows = db.all(
    "SELECT platform, COUNT(*) AS n FROM secretary_history WHERE role='assistant' AND created_at >= ? GROUP BY platform",
    iso,
  );
  return Object.fromEntries(rows.map((r) => [r.platform, Number(r.n)]));
}

export function statsToday() {
  const start = new Date();
  start.setUTCHours(0, 0, 0, 0);
  return statsSince(db.toIso(start));
}

/** Oxirgi suhbatlar ro'yxati (har chat uchun bitta qator). */
export function recentConversations(limit = 30) {
  return db.all(
    `SELECT platform, chat_id, MAX(user_name) AS user_name, COUNT(*) AS messages, MAX(created_at) AS last_at,
            (SELECT content FROM secretary_history h2 WHERE h2.platform=h.platform AND h2.chat_id=h.chat_id
             AND h2.role='user' ORDER BY id DESC LIMIT 1) AS last_message
     FROM secretary_history h WHERE platform != 'test'
     GROUP BY platform, chat_id ORDER BY last_at DESC LIMIT ?`,
    limit,
  );
}

export const conversation = (platform, chatId) =>
  db.all(
    "SELECT role, content, created_at FROM secretary_history WHERE platform=? AND chat_id=? ORDER BY id",
    platform, chatId,
  );
