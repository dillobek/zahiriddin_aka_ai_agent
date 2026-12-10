// Animatsion video: Claude sahnalar rejasini tuzadi, OpenAI rasm va diktor ovozini yaratadi,
// ffmpeg rasmlarni harakatlantirib (zoom), yozuv va ovoz bilan bitta videoga yig'adi.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import * as claude from "../ai/claude.js";
import { ConfigError } from "../ai/errors.js";
import * as media from "../ai/media.js";
import { FFMPEG_PATH } from "../config.js";
import * as settings from "../settings.js";
import { extractJson, ffmpegAvailable, probe, run } from "./montage.js";
import * as prompts from "./prompts.js";

const W = 1080;
const H = 1920;
const FPS = 30;
const FADE = 0.35;
// Rasm bo'lmasa (yoki yaratib bo'lmasa) sahna foni shu ranglardan
const BACKGROUNDS = ["0x1e3a8a", "0x6d28d9", "0x0f766e", "0x9a3412", "0x0e7490", "0xbe185d"];

const FONT_CANDIDATES = [
  process.env.VIDEO_FONT,
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
  "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
  "C:/Windows/Fonts/arialbd.ttf",
  "C:/Windows/Fonts/segoeuib.ttf",
];
let fontCache;
/** Videodagi yozuvlar uchun shrift (topilmasa yozuvsiz ishlaydi). */
export function fontPath() {
  if (fontCache === undefined) fontCache = FONT_CANDIDATES.find((f) => f && fs.existsSync(f)) || null;
  return fontCache;
}

/** ffmpeg filtri ichida fayl yo'li (Windows "C:" ham). */
const ffPath = (p) => p.replaceAll("\\", "/").replaceAll(":", "\\:");

function wrap(text, max = 18, maxLines = 3) {
  const lines = [];
  let line = "";
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    if (line && (line + " " + word).length > max) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.slice(0, maxLines).join("\n");
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

/** Ssenariydan sahnalar rejasi. */
export async function buildStoryboard(scenario) {
  const style = settings.get("video_style");
  const answer = await claude.ask(prompts.STORYBOARD, [
    { role: "user", content: `Vizual uslub: ${style}\n\nSsenariy yoki mavzu:\n${scenario}` },
  ]);
  const data = extractJson(answer);
  const scenes = (Array.isArray(data.scenes) ? data.scenes : [])
    .map((s) => ({
      narration: String(s.narration || "").trim(),
      caption: String(s.caption || "").trim().slice(0, 80),
      imagePrompt: String(s.image_prompt || s.imagePrompt || "").trim(),
      duration: clamp(Number(s.duration) || 4, 2, 12),
    }))
    .filter((s) => s.narration || s.caption || s.imagePrompt)
    .slice(0, 10);
  if (!scenes.length) throw new Error("Claude sahnalar rejasini tuza olmadi");
  return { title: String(data.title || "").trim(), caption: String(data.caption || "").trim(), scenes };
}

/** Bir vaqtda `limit` tadan ko'p vazifa ishlatmaydi. */
async function pool(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function renderScene(scene, i, job) {
  const frames = Math.round(scene.duration * FPS);
  const dur = (frames / FPS).toFixed(3);
  const args = ["-y"];
  const vf = [];
  if (scene.image) {
    args.push("-i", scene.image);
    // Rasm kattalashtiriladi — sekin zoom (juft sahnalarda yaqinlashish, toq sahnalarda uzoqlashish)
    const S = 1.5;
    const step = (0.14 / frames).toFixed(6);
    const z = i % 2 === 0 ? `min(zoom+${step},1.14)` : `if(eq(on,0),1.14,max(zoom-${step},1.0))`;
    vf.push(
      `scale=${W * S}:${H * S}:force_original_aspect_ratio=increase`,
      `crop=${W * S}:${H * S}`,
      `zoompan=z='${z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS}`,
    );
  } else {
    args.push("-f", "lavfi", "-i", `color=c=${BACKGROUNDS[i % BACKGROUNDS.length]}:s=${W}x${H}:r=${FPS}:d=${dur}`);
  }
  vf.push("setsar=1", "format=yuv420p");

  const font = fontPath();
  if (font && scene.caption) {
    const textFile = path.join(job, `caption_${i}.txt`);
    fs.writeFileSync(textFile, wrap(scene.caption), "utf8");
    const big = scene.image ? 64 : 84;
    const y = scene.image ? "h*0.70" : "(h-text_h)/2";
    vf.push(
      `drawtext=fontfile='${ffPath(font)}':textfile='${ffPath(textFile)}':fontsize=${big}:fontcolor=white:` +
        `line_spacing=14:box=1:boxcolor=black@0.45:boxborderw=28:x=(w-text_w)/2:y=${y}:` +
        `alpha='if(lt(t,0.5),t/0.5,1)'`,
    );
  }
  vf.push(`fade=t=in:st=0:d=${FADE}`, `fade=t=out:st=${(frames / FPS - FADE).toFixed(3)}:d=${FADE}`);

  if (scene.voice) args.push("-i", scene.voice);
  else args.push("-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo");
  const af = scene.voice ? "adelay=250|250,aresample=44100,apad" : "anull";

  const out = path.join(job, `scene_${String(i).padStart(2, "0")}.mp4`);
  args.push(
    "-filter_complex", `[0:v]${vf.join(",")}[v];[1:a]${af}[a]`,
    "-map", "[v]", "-map", "[a]", "-t", dur, "-r", String(FPS),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-ar", "44100", "-ac", "2", out,
  );
  const { code, err } = await run(FFMPEG_PATH, args);
  if (code !== 0) throw new Error(`ffmpeg (sahna ${i + 1}) xatosi: ${err.slice(-400)}`);
  return out;
}

/**
 * Animatsion videoni yaratadi.
 * @param {{scenario: string, workDir: string, voice: boolean, onProgress?: (text: string) => any}} opts
 * @returns {Promise<{output: string, caption: string, title: string, notes: string[]}>}
 */
export async function create({ scenario, workDir, voice, onProgress = () => {} }) {
  if (!ffmpegAvailable()) throw new ConfigError("ffmpeg topilmadi. Serverda: sudo apt install -y ffmpeg");
  await onProgress("🧠 Claude sahnalarni rejalashtirmoqda...");
  const board = await buildStoryboard(scenario);
  return produce(board, { workDir, voice, onProgress });
}

/** Tayyor sahnalar rejasidan video yig'adi (scene.image / scene.voice oldindan berilgan bo'lsa, qayta yaratilmaydi). */
export async function produce(board, { workDir, voice, onProgress = () => {} }) {
  const notes = [];
  const scenes = board.scenes;
  const useImages = media.available();
  if (!useImages && !scenes.some((s) => s.image)) notes.push("OpenAI kaliti yo'q — rasmlar o'rniga rangli fon ishlatildi.");
  if (voice && !media.available() && !scenes.some((s) => s.voice)) {
    notes.push("OpenAI kaliti yo'q — diktor ovozisiz tayyorlandi.");
    voice = false;
  }
  if (!fontPath()) notes.push("Serverda shrift topilmadi — ekrandagi yozuvlarsiz (sudo apt install fonts-dejavu-core).");

  const job = path.join(workDir, `anim_${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(job, { recursive: true });

  let done = 0;
  const total = scenes.length;
  await onProgress(`🎨 Rasmlar${voice ? " va diktor ovozi" : ""} tayyorlanmoqda: 0/${total}`);
  let imageError = null;
  await pool(scenes, 3, async (scene, i) => {
    const tasks = [];
    if (!scene.image && useImages && scene.imagePrompt) {
      const file = path.join(job, `img_${i}.png`);
      tasks.push(
        media.image(scene.imagePrompt, file).then(() => (scene.image = file)).catch((e) => {
          if (e instanceof ConfigError) throw e;
          imageError = e.message; // bitta rasm chiqmasa ham video davom etadi (rangli fon)
        }),
      );
    }
    if (voice && (scene.voice || scene.narration)) {
      const file = scene.voice || path.join(job, `voice_${i}.mp3`);
      const make = scene.voice ? Promise.resolve() : media.speak(scene.narration, file);
      tasks.push(
        make.then(async () => {
          scene.voice = file;
          const { duration } = await probe(file);
          scene.duration = clamp(Math.max(scene.duration, duration + 0.7), 2, 20);
        }),
      );
    }
    await Promise.all(tasks);
    done++;
    await onProgress(`🎨 Rasmlar${voice ? " va diktor ovozi" : ""} tayyorlanmoqda: ${done}/${total}`);
  });
  if (imageError) notes.push(`Ba'zi rasmlar chiqmadi, o'rniga rangli fon: ${imageError}`);

  const parts = [];
  for (const [i, scene] of scenes.entries()) {
    await onProgress(`🎞 Video yig'ilmoqda: sahna ${i + 1}/${total}`);
    parts.push(await renderScene(scene, i, job));
  }
  const listFile = path.join(job, "list.txt");
  fs.writeFileSync(listFile, parts.map((p) => `file '${p.replaceAll("\\", "/")}'\n`).join(""), "utf8");
  const output = path.join(job, "animation.mp4");
  const { code, err } = await run(FFMPEG_PATH, [
    "-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-movflags", "+faststart", output,
  ]);
  if (code !== 0) throw new Error(`ffmpeg (birlashtirish) xatosi: ${err.slice(-400)}`);
  for (const p of parts) fs.rmSync(p, { force: true });
  return { output, caption: board.caption, title: board.title, notes };
}
