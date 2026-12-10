// Video uchun OpenAI: diktor ovozi (TTS) va sahna rasmlari. OpenAI kaliti sekretar bilan bir xil.
import fs from "node:fs";

import OpenAI from "openai";

import * as settings from "../settings.js";
import { ConfigError } from "./errors.js";
import { getClient } from "./openai.js";

export const available = () => settings.isSet("openai_api_key");

function mapError(error, what) {
  if (error instanceof OpenAI.AuthenticationError) return new ConfigError("OpenAI API kaliti noto'g'ri.");
  if (error instanceof OpenAI.PermissionDeniedError) {
    return new ConfigError(`OpenAI: ${what} uchun ruxsat yo'q (tashkilotni tasdiqlash kerak bo'lishi mumkin).`);
  }
  if (error instanceof OpenAI.RateLimitError) return new Error(`OpenAI limiti yoki balans tugadi (${what}).`);
  return new Error(`${what}: ${error.message}`);
}

/** Matnni ovozga aylantirib mp3 faylga yozadi. */
export async function speak(text, file) {
  const model = settings.get("video_tts_model");
  const params = { model, voice: settings.get("video_voice"), input: text.slice(0, 4000), response_format: "mp3" };
  if (model.startsWith("gpt-")) params.instructions = settings.get("video_voice_style");
  try {
    const resp = await getClient().audio.speech.create(params);
    fs.writeFileSync(file, Buffer.from(await resp.arrayBuffer()));
    return file;
  } catch (error) {
    throw mapError(error, "Diktor ovozi");
  }
}

/** Vertikal rasm yaratib png faylga yozadi. */
export async function image(prompt, file) {
  const model = settings.get("video_image_model");
  const params = { model, prompt: prompt.slice(0, 3500), n: 1 };
  if (model.startsWith("dall-e")) Object.assign(params, { size: "1024x1792", response_format: "b64_json" });
  else Object.assign(params, { size: "1024x1536", quality: settings.get("video_image_quality") });
  try {
    const resp = await getClient().images.generate(params);
    const b64 = resp.data?.[0]?.b64_json;
    if (!b64) throw new Error("rasm qaytmadi");
    fs.writeFileSync(file, Buffer.from(b64, "base64"));
    return file;
  } catch (error) {
    throw mapError(error, "Rasm");
  }
}
