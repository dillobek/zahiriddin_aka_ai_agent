from app import db
from app.ai import claude_client

HISTORY_LIMIT = 20  # oxirgi nechta xabar Claude ga kontekst sifatida beriladi


class ClaudeAgent:
    def __init__(self, key: str, title: str, emoji: str, system: str, intro: str):
        self.key = key
        self.title = title
        self.emoji = emoji
        self.system = system
        self.intro = intro

    @property
    def button(self) -> str:
        return f"{self.emoji} {self.title}"

    async def _history(self, user_id: int) -> list[dict]:
        rows = await db.fetchall(
            "SELECT role, content FROM agent_history WHERE user_id=? AND agent=? ORDER BY id DESC LIMIT ?",
            (user_id, self.key, HISTORY_LIMIT),
        )
        rows.reverse()
        while rows and rows[0]["role"] != "user":  # Claude birinchi xabar user bo'lishini talab qiladi
            rows.pop(0)
        return [{"role": r["role"], "content": r["content"]} for r in rows]

    async def chat(self, user_id: int, text: str) -> str:
        messages = await self._history(user_id) + [{"role": "user", "content": text}]
        answer = await claude_client.ask(self.system, messages)
        if not answer:
            answer = "(bo'sh javob)"
        now = db.now_iso()
        await db.execute(
            "INSERT INTO agent_history(user_id, agent, role, content, created_at) VALUES(?,?,?,?,?)",
            (user_id, self.key, "user", text, now),
        )
        await db.execute(
            "INSERT INTO agent_history(user_id, agent, role, content, created_at) VALUES(?,?,?,?,?)",
            (user_id, self.key, "assistant", answer, now),
        )
        return answer

    async def reset(self, user_id: int) -> None:
        await db.execute("DELETE FROM agent_history WHERE user_id=? AND agent=?", (user_id, self.key))

    async def last_answer(self, user_id: int) -> str | None:
        row = await db.fetchone(
            "SELECT content FROM agent_history WHERE user_id=? AND agent=? AND role='assistant' ORDER BY id DESC LIMIT 1",
            (user_id, self.key),
        )
        return row["content"] if row else None
