// Claude agentlari bilan suhbat va agentlar orasida uzatish. Video/montaj — video.js da.
import { HANDOFF_PROMPTS } from "../../agents/prompts.js";
import { AGENTS } from "../../agents/registry.js";
import { ConfigError } from "../../ai/errors.js";
import { splitText } from "../../utils.js";
import { agentMenu, BTN, handoffKeyboard, inState, withChatAction } from "../common.js";
import { startPostFlow } from "./publisher.js";
import { offerVideo } from "./video.js";

export async function runAgent(ctx, agentKey, text) {
  const agent = AGENTS[agentKey];
  let answer;
  try {
    answer = await withChatAction(ctx, "typing", () => agent.chat(ctx.from.id, text));
  } catch (e) {
    if (e instanceof ConfigError) return ctx.reply(`⚠️ ${e.message}`);
    console.error("Agent xatosi:", e);
    return ctx.reply(`❌ ${agent.title} xatosi: ${e.message}`);
  }
  const chunks = splitText(answer);
  for (const chunk of chunks.slice(0, -1)) await ctx.reply(chunk);
  await ctx.reply(chunks.at(-1), { reply_markup: handoffKeyboard(agentKey) });
}

export function register(c) {
  const chatting = c.filter(inState("agent_chat"));

  chatting.hears(BTN.reset, async (ctx) => {
    AGENTS[ctx.fsm.data.agent].reset(ctx.from.id);
    await ctx.reply("♻️ Suhbat tarixi tozalandi. Yangi mavzuni yozing.");
  });

  c.callbackQuery(/^handoff:(\w+):(\w+)$/, async (ctx) => {
    const [, target, source] = ctx.match;
    await ctx.answerCallbackQuery();
    const last = AGENTS[source]?.lastAnswer(ctx.from.id);
    if (!last) return ctx.reply("Uzatish uchun javob topilmadi.");
    if (target === "publish") return startPostFlow(ctx, last);
    // Ssenariy Montajchiga: kadrlar bilan montaj yoki animatsion video tanlanadi
    if (target === "editor") return offerVideo(ctx, last);
    const agent = AGENTS[target];
    if (!agent) return;
    ctx.fsm.set("agent_chat", { agent: target });
    await ctx.reply(`${agent.emoji} ${agent.title}ga uzatildi...`, { reply_markup: agentMenu(target) });
    await runAgent(ctx, target, HANDOFF_PROMPTS[target](last));
  });

  chatting.on("message:text", (ctx) => runAgent(ctx, ctx.fsm.data.agent, ctx.message.text));
}
