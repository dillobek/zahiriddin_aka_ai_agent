// Animatsion video (motion design): Claude sahnalar rejasini tuzadi, ffmpeg brend ranglarida harakatlanuvchi fon,
// kinetik yozuvlar, ro'yxatlar, raqamlar, logotip, subtitr, o'tishlar, diktor va fon musiqasi bilan yig'adi.
// OpenAI ulangan bo'lsa sahna fonlariga AI rasm ham chiziladi va diktorni AI o'qiydi.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import * as brand from "../brand.js";
import * as claude from "../ai/claude.js";
import { ConfigError } from "../ai/errors.js";
import * as media from "../ai/media.js";
import { BRAND_DIR, FFMPEG_PATH } from "../config.js";
import * as settings from "../settings.js";
import { extractJson, ffmpegAvailable, probe, run } from "./montage.js";
import * as prompts from "./prompts.js";

const W = 1080;
const H = 1920;
const FPS = 30;
const XF = 0.5; // sahnalar orasidagi o'tish (soniya)
const LAYOUTS = ["hook", "bullets", "stat", "text", "cta"];

const TRANSITIONS = {
  dynamic: ["slideup", "smoothleft", "circleopen", "slideleft", "wipeup", "radial"],
  smooth: ["fade", "smoothup", "dissolve", "fadeblack", "smoothleft"],
  corporate: ["wipeleft", "slideleft", "fade", "smoothleft"],
};

// ---------------------------------------------------------------- shriftlar
const HEADLINE_FONTS = [
  () => path.join(BRAND_DIR, "font.ttf"),
  () => process.env.VIDEO_FONT,
  () => "/usr/share/fonts/truetype/montserrat/Montserrat-ExtraBold.ttf",
  () => "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  () => "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
  () => "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
  () => "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
  () => "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
  () => "C:/Windows/Fonts/arialbd.ttf",
];
const BODY_FONTS = [
  () => "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
  () => "/usr/share/fonts/dejavu/DejaVuSans.ttf",
  () => "/usr/share/fonts/TTF/DejaVuSans.ttf",
  () => "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
  () => "/System/Library/Fonts/Supplemental/Arial.ttf",
  () => "C:/Windows/Fonts/arial.ttf",
];
const firstFile = (list) => list.map((f) => f()).find((f) => f && fs.existsSync(f)) || null;

/** Videodagi sarlavhalar uchun shrift (topilmasa yozuvsiz ishlaydi). */
export const fontPath = () => firstFile(HEADLINE_FONTS);
const bodyFont = () => firstFile(BODY_FONTS) || fontPath();

// ---------------------------------------------------------------- yordamchilar
let filterCache = null;
function hasFilter(name) {
  if (!filterCache) {
    const r = spawnSync(FFMPEG_PATH, ["-hide_banner", "-filters"], { encoding: "utf8", windowsHide: true });
    filterCache = r.stdout || "";
  }
  return new RegExp(`\\s${name}\\s`).test(filterCache);
}

const ffPath = (p) => p.replaceAll("\\", "/").replaceAll(":", "\\:");
const ff = (hex) => `0x${hex.replace("#", "")}`;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (hex, other, f) => {
  const a = rgb(hex);
  const b = rgb(other);
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * f).toString(16).padStart(2, "0")).join("")}`;
};
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const words = (s) => String(s || "").split(/\s+/).filter(Boolean);

/** Matnni satrlarga bo'ladi (taxminiy belgi kengligi bo'yicha). */
function wrap(text, fontSize, maxWidth = W - 160, maxLines = 4) {
  const max = Math.max(8, Math.floor(maxWidth / (fontSize * 0.56)));
  const lines = [];
  let line = "";
  for (const word of words(text)) {
    if (line && (line + " " + word).length > max) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.slice(0, maxLines);
}

/** Sarlavha uchun shrift o'lchami: satrlar kam bo'lsa kattaroq. */
function fitSize(text, base, min, maxLines = 3) {
  for (let size = base; size >= min; size -= 6) {
    const lines = wrap(text, size, W - 160, 99);
    if (lines.length <= maxLines) return size;
  }
  return min;
}

/** Bitta kadrlik PNG yaratadi (lavfi manbasidan). */
async function makePng(file, source) {
  if (fs.existsSync(file)) return file;
  const { code, err } = await run(FFMPEG_PATH, ["-y", "-f", "lavfi", "-i", source, "-frames:v", "1", file]);
  if (code !== 0) throw new Error(`ffmpeg (grafika) xatosi: ${err.slice(-300)}`);
  return file;
}

/** Yumaloq burchakli to'rtburchak (rang, shaffoflik). */
function roundRect(job, w, h, r, hex, alpha) {
  const [R, G, B] = rgb(hex);
  const a = `if(lte(pow(max(max(${r}-X,X-(W-1-${r})),0),2)+pow(max(max(${r}-Y,Y-(H-1-${r})),0),2),${r * r}),${Math.round(255 * alpha)},0)`;
  const file = path.join(job, `rr_${w}x${h}_${r}_${hex.slice(1)}_${alpha}.png`);
  return makePng(file, `color=c=black:s=${w}x${h},format=rgba,geq=r='${R}':g='${G}':b='${B}':a='${a}'`);
}

/** Yumshoq yorug'lik doirasi (bokeh). */
function glow(job, size, hex, alpha) {
  const [R, G, B] = rgb(hex);
  const a = `${Math.round(255 * alpha)}*pow(max(0,1-hypot(X-W/2,Y-H/2)/(W/2)),2)`;
  const file = path.join(job, `glow_${size}_${hex.slice(1)}_${alpha}.png`);
  return makePng(file, `color=c=black:s=${size}x${size},format=rgba,geq=r='${R}':g='${G}':b='${B}':a='${a}'`);
}

/** Pastdan qorayadigan soya (rasm ustidagi yozuvlar o'qilishi uchun). */
function shade(job) {
  const file = path.join(job, "shade.png");
  return makePng(file, `color=c=black:s=${W}x${H},format=rgba,geq=r='0':g='0':b='0':a='255*(0.18+0.72*pow(Y/H,1.7))'`);
}

async function prepLogo(job, width) {
  const file = path.join(job, `logo_${width}.png`);
  if (fs.existsSync(file)) return file;
  const { code, err } = await run(FFMPEG_PATH, ["-y", "-i", brand.LOGO_FILE, "-vf", `scale=${width}:-1:flags=lanczos,format=rgba`, file]);
  if (code !== 0) throw new Error(`Logo o'qilmadi: ${err.slice(-200)}`);
  return file;
}

// ---------------------------------------------------------------- storyboard
export async function buildStoryboard(scenario) {
  const style = settings.get("video_style");
  const answer = await claude.ask(prompts.STORYBOARD, [
    {
      role: "user",
      content: `Brend:\n${brand.promptContext()}\n\nVizual uslub: ${style}\n\nSsenariy yoki mavzu:\n${scenario}`,
    },
  ]);
  const data = extractJson(answer);
  const scenes = (Array.isArray(data.scenes) ? data.scenes : [])
    .map((s) => {
      const layout = LAYOUTS.includes(s.layout) ? s.layout : "text";
      const stat = s.stat && Number.isFinite(Number(s.stat.value))
        ? { value: Number(s.stat.value), suffix: String(s.stat.suffix || "").slice(0, 4), label: String(s.stat.label || "").slice(0, 60) }
        : null;
      return {
        layout: layout === "stat" && !stat ? "text" : layout,
        headline: String(s.headline || s.caption || "").trim().slice(0, 80),
        bullets: (Array.isArray(s.bullets) ? s.bullets : []).map((b) => String(b).trim().slice(0, 50)).filter(Boolean).slice(0, 3),
        stat,
        narration: String(s.narration || "").trim(),
        imagePrompt: String(s.image_prompt || s.imagePrompt || "").trim(),
        duration: clamp(Number(s.duration) || 4, 2.5, 10),
      };
    })
    .map((s) => (s.layout === "bullets" && !s.bullets.length ? { ...s, layout: "text" } : s))
    .filter((s) => s.headline || s.narration)
    .slice(0, 9);
  if (!scenes.length) throw new Error("Claude sahnalar rejasini tuza olmadi");
  return { title: String(data.title || "").trim(), caption: String(data.caption || "").trim(), scenes };
}

/** Diktor o'qishi uchun to'liq matn. */
export const narrationText = (board) => board.scenes.map((s) => s.narration).filter(Boolean).join("\n\n");

// ---------------------------------------------------------------- sahna
class Graph {
  constructor() {
    this.inputs = [];
    this.chains = [];
    this.n = 0;
    this.cur = null;
  }
  input(...args) {
    this.inputs.push(args);
    return this.inputs.length - 1;
  }
  label() {
    return `l${this.n++}`;
  }
  /** Joriy oqimga filtr(lar) qo'shadi. */
  apply(filters) {
    if (!filters.length) return;
    const out = this.label();
    this.chains.push(`[${this.cur}]${filters.join(",")}[${out}]`);
    this.cur = out;
  }
  /** Rasm/qatlamni ustiga qo'yadi. */
  overlay(idx, { x, y, pre = [], start = 0 } = {}) {
    const src = this.label();
    const chain = [`format=rgba`, ...pre];
    if (start > 0) chain.push(`fade=t=in:st=${start.toFixed(2)}:d=0.4:alpha=1`);
    this.chains.push(`[${idx}:v]${chain.join(",")}[${src}]`);
    const out = this.label();
    this.chains.push(`[${this.cur}][${src}]overlay=x='${x}':y='${y}':shortest=1:eval=frame[${out}]`);
    this.cur = out;
  }
}

function textFilter(job, text, o) {
  const file = path.join(job, `t_${crypto.randomBytes(5).toString("hex")}.txt`);
  fs.writeFileSync(file, text, "utf8");
  const d = (o.delay ?? 0).toFixed(2);
  const rise = o.rise ?? 50;
  const y = rise ? `${o.y}+${rise}*pow(max(0,1-(t-${d})/0.5),3)` : `${o.y}`;
  const alpha = `if(lt(t,${d}),0,min(1,(t-${d})/0.35))`;
  const parts = [
    `fontfile='${ffPath(o.font)}'`, `textfile='${ffPath(file)}'`, `expansion=${o.expand ? "normal" : "none"}`,
    `fontsize=${o.size}`, `fontcolor=${o.color}`, `x=${o.x ?? "(w-text_w)/2"}`, `y='${y}'`, `alpha='${alpha}'`,
  ];
  if (o.shadow !== false) parts.push("shadowcolor=black@0.35", "shadowx=0", "shadowy=4");
  if (o.box) parts.push("box=1", `boxcolor=${o.box}`, `boxborderw=${o.boxBorder ?? 20}`);
  if (o.enable) parts.push(`enable='${o.enable}'`);
  return `drawtext=${parts.join(":")}`;
}

/** Bir necha satrni markazlab, ketma-ket chiqaradi. Oxirgi satr pastki chegarasini qaytaradi. */
function lines(job, list, o) {
  const step = Math.round(o.size * (o.lineHeight ?? 1.18));
  const filters = list.map((line, k) =>
    textFilter(job, line, { ...o, y: o.y + k * step, delay: (o.delay ?? 0) + k * (o.stagger ?? 0.12) }),
  );
  return { filters, bottom: o.y + list.length * step };
}

/** Narration'ni subtitr bo'laklariga bo'lib, vaqt bo'yicha taqsimlaydi. */
function subtitleFilters(job, text, from, to, font) {
  const w = words(text);
  if (!w.length || to - from < 0.8) return [];
  const chunks = [];
  for (let i = 0; i < w.length; i += 7) chunks.push(w.slice(i, i + 7));
  const total = w.length;
  const filters = [];
  let t = from;
  for (const chunk of chunks) {
    const len = ((to - from) * chunk.length) / total;
    const a = t.toFixed(2);
    const b = (t + len).toFixed(2);
    const ls = wrap(chunk.join(" "), 50, W - 220, 2);
    ls.forEach((line, k) => {
      filters.push(textFilter(job, line, {
        font, size: 50, color: "white", y: H - 430 + k * 72, delay: 0, rise: 0,
        box: "black@0.55", boxBorder: 18, shadow: false, enable: `between(t,${a},${b})`,
      }));
    });
    t += len;
  }
  return filters;
}

async function renderScene(scene, i, ctx) {
  const { job, b, total, start } = ctx;
  const dur = scene.dur;
  const g = new Graph();
  const c = b.colors;
  const headFont = fontPath();
  const textFont = bodyFont();

  // 1. Fon
  if (scene.image) {
    const idx = g.input("-i", scene.image);
    const frames = Math.round(dur * FPS);
    const S = 1.4;
    const step = (0.12 / frames).toFixed(6);
    const z = i % 2 === 0 ? `min(zoom+${step},1.12)` : `if(eq(on,0),1.12,max(zoom-${step},1.0))`;
    const px = ["iw/2-(iw/zoom/2)", "(iw-iw/zoom)*on/" + frames, "(iw-iw/zoom)*(1-on/" + frames + ")"][i % 3];
    g.cur = `${idx}:v`;
    g.apply([
      `scale=${W * S}:${H * S}:force_original_aspect_ratio=increase`, `crop=${W * S}:${H * S}`,
      `zoompan=z='${z}':x='${px}':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS}`, "setsar=1", "format=rgba",
    ]);
    g.overlay(g.input("-loop", "1", "-i", await shade(job)), { x: 0, y: 0 });
  } else {
    const dark = mix(c.primary, "#000000", 0.45);
    const src = hasFilter("gradients")
      ? `gradients=s=${W}x${H}:c0=${ff(c.primary)}:c1=${ff(c.secondary)}:c2=${ff(dark)}:nb_colors=3:x0=0:y0=0:x1=${W}:y1=${H}:speed=0.012:d=${(dur + 0.1).toFixed(2)}:r=${FPS}:seed=${i * 7 + 3}`
      : `color=c=${ff(c.primary)}:s=${W}x${H}:r=${FPS}:d=${(dur + 0.1).toFixed(2)}`;
    g.cur = `${g.input("-f", "lavfi", "-i", src)}:v`;
    g.apply(["format=rgba"]);
    // Suzib yuruvchi yorug'lik doiralari
    const orbs = [
      [await glow(job, 900, c.accent, 0.35), "-250+120*sin(t*0.45+%)", "180+90*cos(t*0.35+%)"],
      [await glow(job, 1100, c.secondary, 0.40), "W-750+140*cos(t*0.3+%)", "H-1000+110*sin(t*0.4+%)"],
      [await glow(job, 700, "#ffffff", 0.16), "W/2-350+200*sin(t*0.25+%)", "H/2-350+160*cos(t*0.3+%)"],
    ];
    for (const [png, x, y] of orbs) {
      g.overlay(g.input("-loop", "1", "-i", png), { x: x.replaceAll("%", i), y: y.replaceAll("%", i) });
    }
  }

  // 2. Progress chizig'i (butun video bo'yicha)
  const track = await roundRect(job, W, 10, 0, "#ffffff", 0.18);
  g.overlay(g.input("-loop", "1", "-i", track), { x: 0, y: 0 });
  const bar = await roundRect(job, W, 10, 0, c.accent, 1);
  g.overlay(g.input("-loop", "1", "-i", bar), { x: `-W+W*(${start.toFixed(3)}+t)/${total.toFixed(3)}`, y: 0 });

  // 3. Logo (CTA sahnasidan tashqari — burchakda)
  if (b.logo && scene.layout !== "cta") {
    const logo = await prepLogo(job, 150);
    const corner = settings.get("brand_logo_corner");
    const x = corner.endsWith("left") ? "48" : "W-w-48";
    const y = corner.startsWith("bottom") ? "H-h-60" : "56";
    g.overlay(g.input("-loop", "1", "-i", logo), { x, y, start: i === 0 ? 0.2 : 0.01 });
  }

  // 4. Asosiy grafika (layout)
  const fg = [];
  const white = ff(c.text);
  if (headFont) {
    if (scene.layout === "hook") {
      const size = fitSize(scene.headline, 112, 78, 4);
      const ls = wrap(scene.headline, size, W - 160, 4);
      const top = Math.round(H * 0.42 - (ls.length * size * 1.18) / 2);
      const r = lines(job, ls, { font: headFont, size, color: white, y: top, delay: 0.15, stagger: 0.14, rise: 70 });
      fg.push(...r.filters);
      g.apply(fg.splice(0));
      g.overlay(g.input("-loop", "1", "-i", await roundRect(job, 180, 14, 7, c.accent, 1)), {
        x: "(W-w)/2", y: String(r.bottom + 30), start: 0.15 + ls.length * 0.14 + 0.1,
      });
    } else if (scene.layout === "bullets") {
      const size = fitSize(scene.headline, 84, 64, 2);
      const hl = wrap(scene.headline, size, W - 160, 2);
      const r = lines(job, hl, { font: headFont, size, color: white, y: 380, delay: 0.1 });
      g.apply(r.filters);
      let y = r.bottom + 90;
      for (const [k, item] of scene.bullets.entries()) {
        const delay = 0.55 + k * 0.5;
        const card = await roundRect(job, W - 140, 150, 34, "#ffffff", scene.image ? 0.16 : 0.13);
        g.overlay(g.input("-loop", "1", "-i", card), { x: "70", y: String(y), start: delay });
        const dot = await roundRect(job, 56, 56, 28, c.accent, 1);
        g.overlay(g.input("-loop", "1", "-i", dot), { x: "110", y: String(y + 47), start: delay + 0.05 });
        const num = textFilter(job, String(k + 1), { font: headFont, size: 34, color: ff(mix(c.accent, "#000000", 0.7)), x: `138-text_w/2`, y: y + 57, delay: delay + 0.05, rise: 0, shadow: false });
        const itemSize = item.length > 24 ? 46 : 56;
        const tx = textFilter(job, wrap(item, itemSize, W - 380, 2).join("\n"), {
          font: headFont, size: itemSize, color: white, x: "200", y: y + (item.length > 24 ? 26 : 44), delay: delay + 0.1, rise: 30,
        });
        g.apply([num, tx]);
        y += 185;
      }
    } else if (scene.layout === "stat" && scene.stat) {
      const v = scene.stat.value;
      const dec = Number.isInteger(v) ? "d" : "d";
      const hl = wrap(scene.headline, 70, W - 160, 2);
      const r = lines(job, hl, { font: headFont, size: 70, color: white, y: 430, delay: 0.1 });
      g.apply(r.filters);
      const counter = `%{eif:${v}*min(1,max(0,(t-0.45)/1.3)):${dec}}${scene.stat.suffix.replaceAll("%", "\\%")}`;
      g.apply([textFilter(job, counter, { font: headFont, size: 230, color: ff(c.accent), y: r.bottom + 120, delay: 0.4, rise: 40, expand: true })]);
      const lab = wrap(scene.stat.label, 60, W - 200, 2);
      g.apply(lines(job, lab, { font: headFont, size: 60, color: white, y: r.bottom + 420, delay: 0.9 }).filters);
    } else if (scene.layout === "cta") {
      let y = 520;
      if (b.logo) {
        const logo = await prepLogo(job, 380);
        g.overlay(g.input("-loop", "1", "-i", logo), { x: "(W-w)/2", y: `${y}+40*pow(max(0,1-t/0.6),3)`, start: 0.1 });
        y += 430;
      }
      if (b.name) {
        const size = fitSize(b.name, 92, 64, 2);
        const r = lines(job, wrap(b.name, size, W - 160, 2), { font: headFont, size, color: white, y, delay: 0.3 });
        g.apply(r.filters);
        y = r.bottom + 50;
      }
      const ctaText = scene.headline || b.cta;
      if (ctaText) {
        const size = 58;
        const ls = wrap(ctaText, size, W - 260, 2);
        const longest = Math.max(...ls.map((l) => l.length));
        const pw = clamp(Math.round(longest * size * 0.6 + 120), 420, W - 100);
        const ph = Math.round(ls.length * size * 1.2 + 60);
        g.overlay(g.input("-loop", "1", "-i", await roundRect(job, pw, ph, Math.min(ph / 2, 60) | 0, c.accent, 1)), {
          x: "(W-w)/2", y: String(y), start: 0.6,
        });
        g.apply(lines(job, ls, { font: headFont, size, color: ff(mix(c.accent, "#000000", 0.78)), y: y + 32, delay: 0.7, rise: 0, shadow: false }).filters);
        y += ph + 60;
      }
      if (b.contacts) {
        const ls = b.contacts.split(/\r?\n|;/).map((s) => s.trim()).filter(Boolean).slice(0, 3);
        g.apply(lines(job, ls, { font: textFont, size: 50, color: white, y, delay: 1.0, stagger: 0.15 }).filters);
      }
    } else {
      // text
      const size = fitSize(scene.headline, 96, 66, 4);
      const ls = wrap(scene.headline, size, W - 320, 4);
      const ph = Math.round(ls.length * size * 1.18 + 140);
      const top = Math.round(H * 0.40 - ph / 2);
      g.overlay(g.input("-loop", "1", "-i", await roundRect(job, W - 120, ph, 48, scene.image ? "#000000" : "#ffffff", scene.image ? 0.38 : 0.12)), {
        x: "60", y: String(top), start: 0.05,
      });
      g.overlay(g.input("-loop", "1", "-i", await roundRect(job, 12, ph - 90, 6, c.accent, 1)), { x: "110", y: String(top + 45), start: 0.2 });
      g.apply(lines(job, ls, { font: headFont, size, color: white, x: "170", y: top + 70, delay: 0.25 }).filters);
    }

    // 5. Subtitr
    if (settings.getBool("video_subtitles") && scene.narration && scene.layout !== "cta") {
      g.apply(subtitleFilters(job, scene.narration, scene.subFrom, scene.subTo, headFont));
    }
  }

  g.apply(["format=yuv420p"]);
  const out = path.join(job, `scene_${String(i).padStart(2, "0")}.mp4`);
  const args = ["-y"];
  for (const inp of g.inputs) args.push(...inp);
  args.push(
    "-filter_complex", g.chains.join(";"), "-map", `[${g.cur}]`, "-an", "-t", dur.toFixed(3), "-r", String(FPS),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p", out,
  );
  const { code, err } = await run(FFMPEG_PATH, args);
  if (code !== 0) throw new Error(`ffmpeg (sahna ${i + 1}) xatosi: ${err.slice(-600)}`);
  return out;
}

// ---------------------------------------------------------------- yig'ish
async function assemble(parts, scenes, starts, total, voice, b, job) {
  const args = ["-y"];
  parts.forEach((p) => args.push("-i", p));
  let idx = parts.length;
  const chains = [];

  // Video: o'tishlar bilan
  const style = TRANSITIONS[b.motion] || TRANSITIONS.dynamic;
  let v = "0:v";
  for (let k = 1; k < parts.length; k++) {
    const out = `x${k}`;
    chains.push(`[${v}][${k}:v]xfade=transition=${style[(k - 1) % style.length]}:duration=${XF}:offset=${starts[k].toFixed(3)}[${out}]`);
    v = out;
  }
  if (parts.length === 1) {
    chains.push("[0:v]null[x0]");
    v = "x0";
  }

  // Ovoz: diktor bo'laklari sahnalar boshiga joylanadi (orasi jimlik)
  const fmt = "aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo";
  let voiceLabel = null;
  const segs = [];
  let pos = 0;
  const addSilence = (d) => {
    if (d <= 0.01) return;
    const l = `s${segs.length}`;
    chains.push(`anullsrc=r=44100:cl=stereo,atrim=duration=${d.toFixed(3)},${fmt}[${l}]`);
    segs.push(l);
  };
  const addVoice = (file, at, len) => {
    addSilence(at - pos);
    args.push("-i", file);
    const l = `v${segs.length}`;
    chains.push(`[${idx}:a]${fmt}[${l}]`);
    idx++;
    segs.push(l);
    pos = Math.max(pos, at) + len;
  };
  if (voice.mode === "own" && voice.file) addVoice(voice.file, starts[0] + 0.35, voice.duration);
  else {
    scenes.forEach((s, i) => s.voice && addVoice(s.voice, starts[i] + 0.3, s.voiceLen));
  }
  if (segs.length) {
    addSilence(total - pos + 0.5);
    chains.push(`${segs.map((s) => `[${s}]`).join("")}concat=n=${segs.length}:v=0:a=1,atrim=0:${total.toFixed(3)}[voice]`);
    voiceLabel = "voice";
  }

  let audio;
  if (b.music) {
    args.push("-stream_loop", "-1", "-i", b.music);
    const m = idx++;
    chains.push(
      `[${m}:a]${fmt},volume=${b.musicVolume * (voiceLabel ? 1.6 : 1.2)},atrim=0:${total.toFixed(3)},` +
        `afade=t=in:st=0:d=1,afade=t=out:st=${Math.max(0, total - 1.8).toFixed(3)}:d=1.8[mus]`,
    );
    if (voiceLabel) {
      chains.push("[voice]asplit=2[vk][vm]");
      chains.push("[mus][vk]sidechaincompress=threshold=0.02:ratio=9:attack=15:release=450[duck]");
      chains.push("[duck][vm]amix=inputs=2:duration=first:dropout_transition=0,volume=2[aout]");
    } else chains.push("[mus]anull[aout]");
    audio = "aout";
  } else if (voiceLabel) {
    chains.push("[voice]anull[aout]");
    audio = "aout";
  } else {
    chains.push(`anullsrc=r=44100:cl=stereo,atrim=duration=${total.toFixed(3)}[aout]`);
    audio = "aout";
  }

  // Ovoz balandligini ijtimoiy tarmoqlar me'yoriga keltiramiz
  if (voiceLabel || b.music) {
    chains.push(`[${audio}]loudnorm=I=-15:TP=-1.5:LRA=11,${fmt}[afinal]`);
    audio = "afinal";
  }
  const output = path.join(job, "animation.mp4");
  args.push(
    "-filter_complex", chains.join(";"), "-map", `[${v}]`, "-map", `[${audio}]`, "-t", total.toFixed(3),
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", output,
  );
  const { code, err } = await run(FFMPEG_PATH, args);
  if (code !== 0) throw new Error(`ffmpeg (yig'ish) xatosi: ${err.slice(-600)}`);
  return output;
}

/**
 * Tayyor sahnalar rejasidan video yig'adi.
 * voice: {mode: "ai" | "own" | "none", file?: string}  (own — foydalanuvchining ovozli xabari)
 */
export async function produce(board, { workDir, voice = { mode: "none" }, onProgress = () => {} }) {
  if (!ffmpegAvailable()) throw new ConfigError("ffmpeg topilmadi. Serverda: sudo apt install -y ffmpeg");
  const notes = [];
  const b = brand.get();
  const scenes = board.scenes.map((s) => ({ ...s }));
  const job = path.join(workDir, `anim_${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(job, { recursive: true });
  if (!fontPath()) notes.push("Serverda shrift topilmadi — yozuvlarsiz (sudo apt install fonts-dejavu-core).");

  const useImages = media.available() && settings.getBool("video_ai_images");
  let mode = voice.mode;
  if (mode === "ai" && !media.available()) {
    notes.push("AI diktor uchun OpenAI kaliti kerak — ovozsiz tayyorlandi.");
    mode = "none";
  }

  // 1. Rasmlar va AI ovoz
  const total0 = scenes.length;
  let done = 0;
  let imageError = null;
  const needWork = useImages || mode === "ai";
  if (needWork) await onProgress(`🎨 ${useImages ? "Rasmlar" : ""}${useImages && mode === "ai" ? " va " : ""}${mode === "ai" ? "diktor ovozi" : ""} tayyorlanmoqda: 0/${total0}`);
  const style = settings.get("video_style");
  const palette = `${b.colors.primary}, ${b.colors.secondary}, ${b.colors.accent}`;
  const tasks = scenes.map((scene, i) => async () => {
    const jobs = [];
    if (!scene.image && useImages && scene.imagePrompt) {
      const file = path.join(job, `img_${i}.png`);
      const prompt = `${scene.imagePrompt}. Visual style: ${style}. Color palette inspired by ${palette}. Vertical 9:16 composition, no text, no letters, no logos.`;
      jobs.push(media.image(prompt, file).then(() => (scene.image = file)).catch((e) => {
        if (e instanceof ConfigError) throw e;
        imageError = e.message;
      }));
    }
    if (mode === "ai" && scene.narration) {
      const file = path.join(job, `voice_${i}.mp3`);
      jobs.push(media.speak(scene.narration, file).then(async () => {
        scene.voice = file;
        scene.voiceLen = (await probe(file)).duration;
      }));
    }
    await Promise.all(jobs);
    done++;
    if (needWork) await onProgress(`🎨 Tayyorlanmoqda: ${done}/${total0}`);
  });
  const queue = [...tasks];
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (queue.length) await queue.shift()();
  }));
  if (imageError) notes.push(`Ba'zi rasmlar chiqmadi, o'rniga brend fon: ${imageError}`);

  // 2. Sahnalar davomiyligi
  let ownLen = 0;
  if (mode === "own") {
    ownLen = (await probe(voice.file)).duration;
    const weights = scenes.map((s) => Math.max(3, words(s.narration).length) + (s.layout === "cta" ? 2 : 0));
    const sum = weights.reduce((a, x) => a + x, 0);
    const span = ownLen + 1.2;
    scenes.forEach((s, i) => (s.dur = Math.max(2.4, (span * weights[i]) / sum) + XF));
  } else {
    scenes.forEach((s) => {
      const need = s.voiceLen ? s.voiceLen + 0.9 : 0;
      s.dur = clamp(Math.max(s.duration, need), 2.5, 16) + XF;
    });
  }
  scenes.at(-1).dur += 1.0; // oxirgi kadr biroz ushlanadi
  const starts = [];
  let t = 0;
  for (const s of scenes) {
    starts.push(t);
    t += s.dur - XF;
  }
  const total = t + XF;
  scenes.forEach((s) => {
    s.subFrom = 0.35;
    s.subTo = s.dur - XF - 0.1;
  });

  // 3. Render
  const parts = [];
  for (const [i, scene] of scenes.entries()) {
    await onProgress(`🎞 Animatsiya: sahna ${i + 1}/${scenes.length}`);
    parts.push(await renderScene(scene, i, { job, b, total, start: starts[i] }));
  }
  await onProgress("🎚 O'tishlar, ovoz va musiqa qo'shilmoqda...");
  const output = await assemble(parts, scenes, starts, total, { mode, file: voice.file, duration: ownLen }, b, job);
  for (const p of parts) fs.rmSync(p, { force: true });
  return { output, caption: board.caption, title: board.title, notes, duration: total };
}

/** Ssenariydan to'liq video (reja + render). */
export async function create({ scenario, workDir, voice, onProgress = () => {} }) {
  await onProgress("🧠 Claude sahnalarni rejalashtirmoqda...");
  const board = await buildStoryboard(scenario);
  return produce(board, { workDir, voice, onProgress });
}
