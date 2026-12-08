from app.agents import prompts
from app.agents.base import ClaudeAgent

AGENTS: dict[str, ClaudeAgent] = {
    a.key: a
    for a in [
        ClaudeAgent("scenarist", "Ssenarist", "🎬", prompts.SCENARIST,
                    "Video mavzusi, maqsadi va platformasini yozing — ssenariy tayyorlayman."),
        ClaudeAgent("writer", "Yozuvchi", "✍️", prompts.WRITER,
                    "Qanday matn kerak? (post, caption, maqola, reklama...) Mavzuni yozing."),
        ClaudeAgent("consultant", "Maslahatchi", "💡", prompts.CONSULTANT,
                    "Kontent, SMM, strategiya bo'yicha savolingizni yozing."),
        ClaudeAgent("editor", "Montajchi", "🎞", prompts.EDITOR,
                    "Ssenariy yuboring — montaj rejasini tuzaman.\n"
                    "Yoki videolarni (har biri 20 MB gacha) yuborib, «🎬 Montaj qilish» tugmasini bosing — "
                    "avtomatik montaj qilib beraman."),
    ]
}

BUTTON_TO_AGENT = {a.button: a.key for a in AGENTS.values()}

# Agent javobidan keyin qaysi agentlarga uzatish mumkin (algoritm zanjiri)
HANDOFFS: dict[str, list[str]] = {
    "consultant": ["scenarist", "writer"],
    "scenarist": ["writer", "editor"],
    "writer": ["publish"],
    "editor": [],
}
