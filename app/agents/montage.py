"""Montajchi: Claude montaj rejasini (EDL) tuzadi, ffmpeg uni bajaradi."""
import asyncio
import json
import shutil
import uuid
from pathlib import Path

from app.agents import prompts
from app.ai import ConfigError, claude_client
from app.config import FFMPEG_PATH, FFPROBE_PATH

SIZES = {"vertical": (1080, 1920), "horizontal": (1920, 1080), "square": (1080, 1080)}


def ffmpeg_available() -> bool:
    return bool(shutil.which(FFMPEG_PATH) and shutil.which(FFPROBE_PATH))


async def _run(*args: str) -> tuple[int, str, str]:
    proc = await asyncio.create_subprocess_exec(
        *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
    )
    out, err = await proc.communicate()
    return proc.returncode, out.decode(errors="ignore"), err.decode(errors="ignore")


async def probe(path: Path) -> dict:
    code, out, err = await _run(
        FFPROBE_PATH, "-v", "error", "-show_entries", "format=duration:stream=codec_type",
        "-of", "json", str(path),
    )
    if code != 0:
        raise RuntimeError(f"ffprobe xatosi: {err[-300:]}")
    data = json.loads(out)
    duration = float(data.get("format", {}).get("duration", 0) or 0)
    has_audio = any(s.get("codec_type") == "audio" for s in data.get("streams", []))
    return {"duration": round(duration, 2), "has_audio": has_audio}


def _extract_json(text: str) -> dict:
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("Claude JSON qaytarmadi")
    return json.loads(text[start:end + 1])


async def build_plan(clips: list[dict], instruction: str) -> dict:
    listing = "\n".join(f"Klip {i + 1}: davomiyligi {c['duration']} s" for i, c in enumerate(clips))
    answer = await claude_client.ask(
        prompts.MONTAGE_EDL,
        [{"role": "user", "content": f"Kliplar:\n{listing}\n\nTalab: {instruction}"}],
        max_tokens=2000,
    )
    plan = _extract_json(answer)
    segments = []
    for seg in plan.get("segments", []):
        idx = int(seg.get("clip", 0)) - 1
        if not 0 <= idx < len(clips):
            continue
        dur = clips[idx]["duration"]
        start = max(0.0, float(seg.get("start", 0)))
        end = min(dur, float(seg.get("end", dur)))
        if end - start >= 0.3:
            segments.append({"clip": idx, "start": start, "end": end})
    if not segments:
        raise ValueError("Montaj rejasida yaroqli bo'lak yo'q")
    fmt = plan.get("format") if plan.get("format") in SIZES else "vertical"
    return {"format": fmt, "segments": segments, "note": str(plan.get("note", ""))}


async def render(clips: list[dict], plan: dict, work_dir: Path) -> Path:
    if not ffmpeg_available():
        raise ConfigError("ffmpeg topilmadi. Uni o'rnating va PATH ga qo'shing (yoki .env da FFMPEG_PATH).")
    w, h = SIZES[plan["format"]]
    vf = f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30"
    job = work_dir / f"job_{uuid.uuid4().hex[:8]}"
    job.mkdir(parents=True, exist_ok=True)
    parts: list[Path] = []
    for i, seg in enumerate(plan["segments"]):
        clip = clips[seg["clip"]]
        dur = seg["end"] - seg["start"]
        part = job / f"part_{i:03d}.mp4"
        args = [FFMPEG_PATH, "-y", "-ss", f"{seg['start']:.2f}", "-t", f"{dur:.2f}", "-i", clip["path"]]
        if clip["has_audio"]:
            args += ["-map", "0:v:0", "-map", "0:a:0"]
        else:
            args += ["-f", "lavfi", "-t", f"{dur:.2f}", "-i", "anullsrc=r=44100:cl=stereo",
                     "-map", "0:v:0", "-map", "1:a:0", "-shortest"]
        args += ["-vf", vf, "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
                 "-c:a", "aac", "-ar", "44100", "-ac", "2", str(part)]
        code, _, err = await _run(*args)
        if code != 0:
            raise RuntimeError(f"ffmpeg (bo'lak {i + 1}) xatosi: {err[-400:]}")
        parts.append(part)

    list_file = job / "list.txt"
    list_file.write_text("".join(f"file '{p.as_posix()}'\n" for p in parts), encoding="utf-8")
    output = job / "result.mp4"
    code, _, err = await _run(FFMPEG_PATH, "-y", "-f", "concat", "-safe", "0", "-i", str(list_file),
                              "-c", "copy", "-movflags", "+faststart", str(output))
    if code != 0:
        raise RuntimeError(f"ffmpeg (birlashtirish) xatosi: {err[-400:]}")
    for p in parts:
        p.unlink(missing_ok=True)
    return output
