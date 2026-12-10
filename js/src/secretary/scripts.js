// Sekretar mavzu scriptlari:
//   mode "ai"    — sekretar (AI) shu mavzuda yozilgan scriptga amal qiladi
//   mode "exact" — xabarda kalit so'z bo'lsa, aynan shu matn yuboriladi (AI kerak emas)
import * as db from "../db.js";

export const MODES = { ai: "AI shu scriptga amal qiladi", exact: "Aynan shu matnni yuboradi" };
export const CHANNELS = {
  tg_user: "Telegram akkaunt",
  tg_business: "Telegram Business",
  tg_group: "Telegram guruh",
  ig_dm: "Instagram direct",
  ig_comment: "Instagram komment",
};

const normalize = (s) =>
  String(s || "").toLowerCase().replace(/[‘’`ʻʼ]/g, "'").replace(/\s+/g, " ").trim();

export const parseKeywords = (s) =>
  [...new Set(String(s || "").split(/[,\n;]/).map(normalize).filter(Boolean))].slice(0, 30);

const forChannel = (row, channel) =>
  channel === "test" || row.channels === "all" || row.channels.split(",").includes(channel);

export const list = () => db.all("SELECT * FROM scripts ORDER BY enabled DESC, title COLLATE NOCASE");
export const get = (id) => db.get("SELECT * FROM scripts WHERE id=?", id);

export function save({ id, title, keywords, body, mode, channels }) {
  const now = db.nowIso();
  const kw = parseKeywords(keywords).join(", ");
  const ch = !channels?.length || channels.includes("all") ? "all" : channels.filter((c) => CHANNELS[c]).join(",") || "all";
  const m = MODES[mode] ? mode : "ai";
  if (id) {
    db.run("UPDATE scripts SET title=?, keywords=?, body=?, mode=?, channels=?, updated_at=? WHERE id=?", title, kw, body, m, ch, now, id);
    return Number(id);
  }
  return db.run(
    "INSERT INTO scripts(title, keywords, body, mode, channels, created_at, updated_at) VALUES(?,?,?,?,?,?,?)",
    title, kw, body, m, ch, now, now,
  );
}

export const remove = (id) => db.run("DELETE FROM scripts WHERE id=?", id);
export const toggle = (id) => db.run("UPDATE scripts SET enabled = 1 - enabled WHERE id=?", id);

/** Kalit so'z xabarda bormi: bitta so'z — so'z boshidan (narx → narxi), ibora — to'liq. */
function hasKeyword(text, kw) {
  if (kw.includes(" ")) return text.includes(kw);
  return text.split(/[^\p{L}\p{N}']+/u).some((w) => w.startsWith(kw));
}

/** Xabarga mos script (avval "exact", keyin "ai"). */
export function match(text, channel) {
  const t = normalize(text);
  if (!t) return null;
  const rows = db.all("SELECT * FROM scripts WHERE enabled=1 AND keywords != ''").filter((r) => forChannel(r, channel));
  const hits = rows.filter((r) => parseKeywords(r.keywords).some((kw) => hasKeyword(t, kw)));
  if (!hits.length) return null;
  hits.sort((a, b) => (a.mode === "exact" ? -1 : 0) - (b.mode === "exact" ? -1 : 0));
  return hits[0];
}

export const countHit = (id) => db.run("UPDATE scripts SET hits = hits + 1 WHERE id=?", id);

/** AI sekretar uchun: shu kanaldagi barcha "ai" scriptlar matni. */
export function aiContext(channel) {
  const rows = db.all("SELECT * FROM scripts WHERE enabled=1 AND mode='ai'").filter((r) => forChannel(r, channel));
  if (!rows.length) return "";
  return rows
    .map((r) => `### ${r.title}${r.keywords ? ` (kalit so'zlar: ${r.keywords})` : ""}\n${r.body}`)
    .join("\n\n");
}
