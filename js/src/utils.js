import { TIMEZONE } from "./config.js";

/** Telegram 4096 belgi chegarasi uchun matnni bo'laklarga ajratadi (iloji boricha qator bo'yicha). */
export function splitText(text, limit = 4000) {
  text = text || "";
  const chunks = [];
  while (text.length > limit) {
    let cut = text.lastIndexOf("\n", limit);
    if (cut < limit / 2) cut = text.lastIndexOf(" ", limit);
    if (cut < limit / 2) cut = limit;
    chunks.push(text.slice(0, cut));
    text = text.slice(cut).replace(/^\n+/, "");
  }
  if (text || chunks.length === 0) chunks.push(text || "—");
  return chunks;
}

const fmt = new Intl.DateTimeFormat("ru-RU", {
  timeZone: TIMEZONE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
});

/** UTC ISO -> "09.12.2026 18:30" (mahalliy vaqt) */
export function fmtLocal(iso) {
  if (!iso) return "—";
  return fmt.format(new Date(iso)).replace(",", "");
}

export const truncate = (s, n) => (s && s.length > n ? s.slice(0, n - 1) + "…" : s || "");
