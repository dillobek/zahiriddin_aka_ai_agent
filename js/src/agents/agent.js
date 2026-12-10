import * as brand from "../brand.js";
import * as claude from "../ai/claude.js";
import * as db from "../db.js";

const HISTORY_LIMIT = 20; // oxirgi nechta xabar kontekst sifatida beriladi

export class ClaudeAgent {
  constructor({ key, title, emoji, system, intro, description }) {
    Object.assign(this, { key, title, emoji, system, intro, description });
  }

  get button() {
    return `${this.emoji} ${this.title}`;
  }

  history(userId) {
    const rows = db
      .all(
        "SELECT role, content FROM agent_history WHERE user_id=? AND agent=? ORDER BY id DESC LIMIT ?",
        userId, this.key, HISTORY_LIMIT,
      )
      .reverse();
    while (rows.length && rows[0].role !== "user") rows.shift(); // birinchi xabar user bo'lishi shart
    return rows.map((r) => ({ role: r.role, content: r.content }));
  }

  async chat(userId, text) {
    const messages = [...this.history(userId), { role: "user", content: text }];
    const brandInfo = brand.promptContext();
    const system = brandInfo.includes("Brend nomi") || brandInfo.includes("Faoliyat turi")
      ? `${this.system}\n\nFoydalanuvchining biznesi (javoblarni shunga moslab yoz):\n${brandInfo}`
      : this.system;
    const answer = (await claude.ask(system, messages)) || "(bo'sh javob)";
    const now = db.nowIso();
    const insert = "INSERT INTO agent_history(user_id, agent, role, content, created_at) VALUES(?,?,?,?,?)";
    db.run(insert, userId, this.key, "user", text, now);
    db.run(insert, userId, this.key, "assistant", answer, now);
    return answer;
  }

  reset(userId) {
    db.run("DELETE FROM agent_history WHERE user_id=? AND agent=?", userId, this.key);
  }

  lastAnswer(userId) {
    return db.get(
      "SELECT content FROM agent_history WHERE user_id=? AND agent=? AND role='assistant' ORDER BY id DESC LIMIT 1",
      userId, this.key,
    )?.content ?? null;
  }
}
