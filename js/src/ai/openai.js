// OpenAI — sekretar avto-javoblari uchun
import OpenAI from "openai";

import * as settings from "../settings.js";
import { ConfigError } from "./errors.js";

let client = null;
let clientKey = null;

export function getClient() {
  const key = settings.get("openai_api_key");
  if (!key) throw new ConfigError("OpenAI API kaliti kiritilmagan. Panel → Ulanishlar → OpenAI.");
  if (!client || clientKey !== key) {
    client = new OpenAI({ apiKey: key });
    clientKey = key;
  }
  return client;
}

export async function chat(messages, maxTokens = 500) {
  try {
    const resp = await getClient().chat.completions.create({
      model: settings.get("openai_model"),
      messages,
      max_completion_tokens: maxTokens,
    });
    return (resp.choices[0]?.message?.content || "").trim();
  } catch (error) {
    if (error instanceof OpenAI.AuthenticationError) throw new ConfigError("OpenAI API kaliti noto'g'ri.");
    throw error;
  }
}

export const ping = () => chat([{ role: "user", content: "Say OK" }], 16);
