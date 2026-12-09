// Claude: API kaliti (rasmiy @anthropic-ai/sdk) yoki Claude akkaunti (Claude Code CLI) orqali.
import Anthropic from "@anthropic-ai/sdk";

import * as settings from "../settings.js";
import * as claudeCli from "./claudeCli.js";
import { ConfigError } from "./errors.js";

let client = null;
let clientKey = null;

function getClient() {
  const key = settings.get("anthropic_api_key");
  if (!key) throw new ConfigError("Anthropic API kaliti kiritilmagan. Panel → Ulanishlar → Claude.");
  if (!client || clientKey !== key) {
    client = new Anthropic({ apiKey: key });
    clientKey = key;
  }
  return client;
}

export const usesSubscription = () => settings.get("claude_backend") !== "api";

// Rad etish (refusal) bo'lsa so'rovni server o'zi boshqa modelda qayta bajaradi
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5", "claude-fable-5-1", "claude-fable-5-2"]);

/**
 * @param {string} system
 * @param {{role: "user"|"assistant", content: string}[]} messages
 * @param {{maxTokens?: number}} [opts]
 */
export async function ask(system, messages, opts = {}) {
  if (usesSubscription()) return claudeCli.ask(system, messages);

  const anthropic = getClient();
  const model = settings.get("claude_model");
  const params = {
    model,
    max_tokens: opts.maxTokens ?? 16000,
    system,
    messages,
  };
  if (!model.includes("haiku-4")) params.output_config = { effort: settings.get("claude_effort") || "medium" };

  let response;
  try {
    if (FALLBACK_MODELS.has(model)) {
      response = await anthropic.beta.messages
        .stream({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
        .finalMessage();
    } else {
      response = await anthropic.messages.stream(params).finalMessage();
    }
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) {
      throw new ConfigError("Anthropic API kaliti noto'g'ri yoki bekor qilingan.");
    } else if (error instanceof Anthropic.PermissionDeniedError) {
      throw new ConfigError("API kalitida bu modelga ruxsat yo'q.");
    } else if (error instanceof Anthropic.NotFoundError) {
      throw new ConfigError(`Model topilmadi: ${model}. Panelda model nomini tekshiring.`);
    } else if (error instanceof Anthropic.RateLimitError) {
      throw new Error("Claude so'rovlar limiti tugadi, birozdan keyin urinib ko'ring.");
    } else if (error instanceof Anthropic.APIError) {
      throw new Error(`Claude API xatosi (${error.status ?? "tarmoq"}): ${error.message}`);
    }
    throw error;
  }

  if (response.stop_reason === "refusal") {
    throw new Error("Claude bu so'rovga javob berishdan bosh tortdi. So'rovni boshqacha yozib ko'ring.");
  }
  return response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("")
    .trim();
}

export const ping = () => ask("Answer with one word.", [{ role: "user", content: "Say OK" }], { maxTokens: 1024 });
