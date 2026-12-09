import { ClaudeAgent } from "./agent.js";
import * as prompts from "./prompts.js";

const list = [
  new ClaudeAgent({
    key: "consultant", title: "Maslahatchi", emoji: "💡", system: prompts.CONSULTANT,
    description: "SMM strategiya, kontent-reja va g'oyalar",
    intro: "Kontent, SMM, strategiya bo'yicha savolingizni yozing.",
  }),
  new ClaudeAgent({
    key: "scenarist", title: "Ssenarist", emoji: "🎬", system: prompts.SCENARIST,
    description: "Reels, Shorts va YouTube ssenariylari",
    intro: "Video mavzusi, maqsadi va platformasini yozing — ssenariy tayyorlayman.",
  }),
  new ClaudeAgent({
    key: "writer", title: "Yozuvchi", emoji: "✍️", system: prompts.WRITER,
    description: "Post, caption, maqola va reklama matnlari",
    intro: "Qanday matn kerak? (post, caption, maqola, reklama...) Mavzuni yozing.",
  }),
  new ClaudeAgent({
    key: "editor", title: "Montajchi", emoji: "🎞", system: prompts.EDITOR,
    description: "Montaj rejasi va ffmpeg bilan avto-montaj",
    intro:
      "Ssenariy yuboring — montaj rejasini tuzaman.\n" +
      "Yoki videolarni (har biri 20 MB gacha) yuborib, «🎬 Montaj qilish» tugmasini bosing — avtomatik montaj qilib beraman.",
  }),
];

export const AGENTS = Object.fromEntries(list.map((a) => [a.key, a]));
export const BUTTON_TO_AGENT = Object.fromEntries(list.map((a) => [a.button, a.key]));

// Agent javobidan keyin qaysi agentlarga uzatish mumkin (algoritm zanjiri)
export const HANDOFFS = {
  consultant: ["scenarist", "writer"],
  scenarist: ["writer", "editor"],
  writer: ["publish"],
  editor: [],
};
