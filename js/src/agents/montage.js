// Montajchi: Claude montaj rejasini (EDL) tuzadi, ffmpeg uni bajaradi.
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import * as claude from "../ai/claude.js";
import { ConfigError } from "../ai/errors.js";
import * as media from "../ai/media.js";
import { FFMPEG_PATH, FFPROBE_PATH } from "../config.js";
import * as prompts from "./prompts.js";

export const SIZES = { vertical: [1080, 1920], horizontal: [1920, 1080], square: [1080, 1080] };

let ffmpegOk = null;
export function ffmpegAvailable() {
  if (ffmpegOk === null) {
    const ok = (bin) => spawnSync(bin, ["-version"], { stdio: "ignore", windowsHide: true }).status === 0;
    ffmpegOk = ok(FFMPEG_PATH) && ok(FFPROBE_PATH);
  }
  return ffmpegOk;
}

export function run(bin, args) {
  return new Promise((resolve) => {
    const proc = spawn(bin, args, { windowsHide: true });
    let out = "";
    let err = "";
    proc.stdout.on("data", (d) => (out += d));
    proc.stderr.on("data", (d) => (err += d));
    proc.on("error", (e) => resolve({ code: -1, out, err: e.message }));
    proc.on("close", (code) => resolve({ code, out, err }));
  });
}

export async function probe(file) {
  const { code, out, err } = await run(FFPROBE_PATH, [
    "-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", file,
  ]);
  if (code !== 0) throw new Error(`ffprobe xatosi: ${err.slice(-300)}`);
  const data = JSON.parse(out);
  const duration = Number(data.format?.duration) || 0;
  const hasAudio = (data.streams || []).some((s) => s.codec_type === "audio");
  return { duration: Math.round(duration * 100) / 100, hasAudio };
}

export function extractJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1) throw new Error("Claude JSON qaytarmadi");
  return JSON.parse(text.slice(start, end + 1));
}

export async function buildPlan(clips, instruction, { scenario = "", voice = false } = {}) {
  const listing = clips.map((c, i) => `Klip ${i + 1}: davomiyligi ${c.duration} s`).join("\n");
  const parts = [`Kliplar:\n${listing}`, `Talab: ${instruction}`];
  if (scenario) parts.push(`Ssenariy:\n${scenario}`);
  parts.push(voice ? "Diktor ovozi KERAK — voiceover ni to'ldir." : "Diktor ovozi kerak emas — voiceover bo'sh satr bo'lsin.");
  const answer = await claude.ask(prompts.MONTAGE_EDL, [{ role: "user", content: parts.join("\n\n") }]);
  const plan = extractJson(answer);
  const segments = [];
  for (const seg of plan.segments || []) {
    const idx = Number(seg.clip) - 1;
    if (!(idx >= 0 && idx < clips.length)) continue;
    const dur = clips[idx].duration;
    const start = Math.max(0, Number(seg.start) || 0);
    const end = Math.min(dur, Number(seg.end ?? dur));
    if (end - start >= 0.3) segments.push({ clip: idx, start, end });
  }
  if (!segments.length) throw new Error("Montaj rejasida yaroqli bo'lak yo'q");
  const format = SIZES[plan.format] ? plan.format : "vertical";
  return {
    format, segments, note: String(plan.note || ""),
    voiceover: voice ? String(plan.voiceover || "").trim() : "",
    caption: String(plan.caption || "").trim(),
  };
}

export async function render(clips, plan, workDir) {
  if (!ffmpegAvailable()) throw new ConfigError("ffmpeg topilmadi. O'rnating (yoki .env da FFMPEG_PATH).");
  const [w, h] = SIZES[plan.format];
  const vf = `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30`;
  const job = path.join(workDir, `job_${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(job, { recursive: true });

  const parts = [];
  for (const [i, seg] of plan.segments.entries()) {
    const clip = clips[seg.clip];
    const dur = (seg.end - seg.start).toFixed(2);
    const part = path.join(job, `part_${String(i).padStart(3, "0")}.mp4`);
    const args = ["-y", "-ss", seg.start.toFixed(2), "-t", dur, "-i", clip.path];
    if (clip.hasAudio) args.push("-map", "0:v:0", "-map", "0:a:0");
    else args.push("-f", "lavfi", "-t", dur, "-i", "anullsrc=r=44100:cl=stereo", "-map", "0:v:0", "-map", "1:a:0", "-shortest");
    args.push("-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
      "-c:a", "aac", "-ar", "44100", "-ac", "2", part);
    const { code, err } = await run(FFMPEG_PATH, args);
    if (code !== 0) throw new Error(`ffmpeg (bo'lak ${i + 1}) xatosi: ${err.slice(-400)}`);
    parts.push(part);
  }

  const listFile = path.join(job, "list.txt");
  fs.writeFileSync(listFile, parts.map((p) => `file '${p.replaceAll("\\", "/")}'\n`).join(""), "utf8");
  const output = path.join(job, "result.mp4");
  const { code, err } = await run(FFMPEG_PATH, [
    "-y", "-f", "concat", "-safe", "0", "-i", listFile, "-c", "copy", "-movflags", "+faststart", output,
  ]);
  if (code !== 0) throw new Error(`ffmpeg (birlashtirish) xatosi: ${err.slice(-400)}`);
  for (const p of parts) fs.rmSync(p, { force: true });
  if (!plan.voiceover) return output;

  // Diktor ovozi: kliplarning o'z ovozi pasaytiriladi, diktor ustiga qo'yiladi
  const voiceFile = path.join(job, "voice.mp3");
  await media.speak(plan.voiceover, voiceFile);
  const mixed = path.join(job, "result_voice.mp4");
  const mix = await run(FFMPEG_PATH, [
    "-y", "-i", output, "-i", voiceFile,
    "-filter_complex",
    "[0:a]volume=0.22[bg];[1:a]adelay=300|300,aresample=44100,apad[v];" +
      "[bg][v]amix=inputs=2:duration=first:dropout_transition=0,volume=2[a]",
    "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-ar", "44100", "-ac", "2",
    "-movflags", "+faststart", mixed,
  ]);
  if (mix.code !== 0) throw new Error(`ffmpeg (diktor ovozi) xatosi: ${mix.err.slice(-400)}`);
  fs.rmSync(output, { force: true });
  return mixed;
}
