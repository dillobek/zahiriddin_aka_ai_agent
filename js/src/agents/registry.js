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
    description: "Kadrlar bilan avto-montaj, animatsion video va diktor ovozi",
    intro:
      "Nima qilamiz?\n" +
      "• 🎥 Kadrlar bilan: videolarni (har biri 20 MB gacha) yuboring va «🎬 Montaj qilish» ni bosing.\n" +
      "• ✨ Animatsion video: «✨ Animatsion video» ni bosing — kadrlarsiz, noldan yarataman.\n" +
      "• Yoki ssenariy yuboring — montaj rejasini yozib beraman.",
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
