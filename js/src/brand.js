// Brend: nom, faoliyat turi, ranglar, logo, fon musiqasi. Videolar, ssenariylar va sekretar shundan foydalanadi.
import fs from "node:fs";
import path from "node:path";

import { BRAND_DIR } from "./config.js";
import * as settings from "./settings.js";

export const LOGO_FILE = path.join(BRAND_DIR, "logo.png");
export const MUSIC_FILE = path.join(BRAND_DIR, "music.mp3");
export const FONT_FILE = path.join(BRAND_DIR, "font.ttf");
export const PREVIEW_FILE = path.join(BRAND_DIR, "preview.mp4");
export const hasFont = () => fs.existsSync(FONT_FILE);

const HEX = /^#[0-9a-f]{6}$/i;
export const DEFAULT_COLORS = { primary: "#4f46e5", secondary: "#0ea5e9", accent: "#f59e0b", text: "#ffffff" };

export const BUSINESS_TYPES = [
  ["", "Tanlanmagan"],
  ["medicine", "Tibbiyot / klinika"],
  ["education", "Ta'lim / o'quv markaz"],
  ["food", "Restoran / kafe / yetkazib berish"],
  ["beauty", "Go'zallik / salon"],
  ["retail", "Do'kon / savdo"],
  ["realestate", "Ko'chmas mulk / qurilish"],
  ["auto", "Avto / servis"],
  ["it", "IT / texnologiya"],
  ["finance", "Moliya / bank / sug'urta"],
  ["travel", "Turizm / sayohat"],
  ["fitness", "Sport / fitnes"],
  ["services", "Xizmatlar"],
  ["other", "Boshqa"],
];

export const FONT_STYLES = [
  ["modern", "Zamonaviy (qalin)"],
  ["clean", "Toza (oddiy)"],
];

export const MOTION_STYLES = [
  ["dynamic", "Dinamik — tez, energiyali"],
  ["smooth", "Silliq — sokin, premium"],
  ["corporate", "Korporativ — qat'iy, ishonchli"],
];

export function colors() {
  const pick = (key, def) => {
    const v = settings.get(`brand_${key}`);
    return HEX.test(v) ? v.toLowerCase() : def;
  };
  return {
    primary: pick("primary", DEFAULT_COLORS.primary),
    secondary: pick("secondary", DEFAULT_COLORS.secondary),
    accent: pick("accent", DEFAULT_COLORS.accent),
    text: pick("text_color", DEFAULT_COLORS.text),
  };
}

export const hasLogo = () => fs.existsSync(LOGO_FILE);
export const hasMusic = () => fs.existsSync(MUSIC_FILE);

/** Brend ma'lumoti — barcha sozlamalar bitta obyektda. */
export function get() {
  const type = settings.get("brand_type");
  return {
    name: settings.get("brand_name"),
    type,
    typeName: (type && BUSINESS_TYPES.find(([k]) => k === type)?.[1]) || "",
    description: settings.get("brand_description"),
    audience: settings.get("brand_audience"),
    tone: settings.get("brand_tone"),
    cta: settings.get("brand_cta"),
    contacts: settings.get("brand_contacts"),
    motion: settings.get("brand_motion") || "dynamic",
    musicVolume: Math.min(1, Math.max(0, Number(settings.get("brand_music_volume") || 0.18))),
    colors: colors(),
    logo: hasLogo() ? LOGO_FILE : null,
    music: hasMusic() ? MUSIC_FILE : null,
  };
}

/** Claude uchun qisqa brend tavsifi (ssenariy va storyboard prompt'lariga qo'shiladi). */
export function promptContext() {
  const b = get();
  const lines = [];
  if (b.name) lines.push(`Brend nomi: ${b.name}`);
  if (b.typeName) lines.push(`Faoliyat turi: ${b.typeName}`);
  if (b.description) lines.push(`Biznes haqida: ${b.description}`);
  if (b.audience) lines.push(`Maqsadli auditoriya: ${b.audience}`);
  if (b.tone) lines.push(`Muloqot ohangi: ${b.tone}`);
  if (b.cta) lines.push(`Chaqiriq (CTA): ${b.cta}`);
  if (b.contacts) lines.push(`Aloqa: ${b.contacts}`);
  lines.push(`Brend ranglari: asosiy ${b.colors.primary}, ikkinchi ${b.colors.secondary}, urg'u ${b.colors.accent}`);
  return lines.join("\n");
}
