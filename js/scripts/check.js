// Tezkor tekshiruv: asosiy mantiqni vaqtinchalik bazada sinaydi (tarmoq va kalitlarsiz).
// Ishga tushirish: npm run check
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-agent-check-"));
process.env.DATA_DIR = tmp;
process.env.SECRET_KEY = "";
process.env.TIMEZONE = "Asia/Tashkent";

const config = await import("../src/config.js");
const db = await import("../src/db.js");
const settings = await import("../src/settings.js");
const users = await import("../src/users.js");
const publisher = await import("../src/publisher/service.js");
const { splitText } = await import("../src/utils.js");

let passed = 0;
const test = async (name, fn) => {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

db.initDb();
settings.load();
users.load();

await test("SECRET_KEY yaratiladi va saqlanadi", () => {
  assert.ok(config.SECRET_KEY.length > 40);
  assert.equal(fs.readFileSync(path.join(tmp, "secret_key"), "utf8"), config.SECRET_KEY);
});

await test("vaqtni o'qish: to'g'ri formatlar", () => {
  for (const s of ["18:30", "09.12 18:30", "2027-01-05 10:00", "+30m", "+2h"]) assert.ok(publisher.parseTime(s), s);
});

await test("vaqtni o'qish: mavjud bo'lmagan sanalar null", () => {
  for (const s of ["35.12 18:30", "25:00", "12:99", "2026-02-30 10:00", "31/02 10:00", "salom", ""]) {
    assert.equal(publisher.parseTime(s), null, s);
  }
});

await test("Toshkent vaqti UTC ga to'g'ri o'giriladi (+05:00)", () => {
  assert.equal(publisher.zonedToDate(2027, 1, 5, 10, 0).toISOString(), "2027-01-05T05:00:00.000Z");
});

await test("splitText 4000 belgidan bo'ladi", () => {
  const chunks = splitText("a\n".repeat(5000));
  assert.ok(chunks.length > 1 && chunks.every((c) => c.length <= 4000));
  assert.deepEqual(splitText(""), ["—"]);
});

await test("sozlamalar: DB -> env -> default", () => {
  assert.equal(settings.get("openai_model"), "gpt-4.1-mini");
  settings.set("openai_model", "x");
  assert.equal(settings.get("openai_model"), "x");
  assert.equal(settings.getBool("sec_ig_dm"), true);
});

await test("ruxsatlar: so'rov, berish, olish", () => {
  assert.equal(users.requestAccess(111, "Ali", "ali"), true);
  assert.equal(users.requestAccess(111, "Ali", "ali"), false);
  assert.equal(users.isAllowed(111), false);
  users.grant(111, "admin");
  assert.equal(users.isAdmin(111), true);
  users.revoke(111);
  assert.equal(users.isAllowed(111), false);
  users.remove(111);
  assert.equal(users.get(111), null);
});

await test("navbat: yaratish, bekor qilish, qayta urinish", () => {
  const id = publisher.createPost({ text: "salom", targets: ["telegram"], publishAt: new Date() });
  assert.equal(publisher.getPost(id).status, "scheduled");
  assert.equal(publisher.cancel(id), true);
  assert.equal(publisher.cancel(id), false);
  db.run("UPDATE posts SET status='failed' WHERE id=?", id);
  assert.equal(publisher.retry(id), true);
});

await test("validatsiya: Instagram media va ulanishsiz rad etiladi", () => {
  const problems = publisher.validate(null, ["telegram", "instagram"]);
  assert.ok(problems.length >= 3);
});

await test("mavzu scriptlari: kalit so'z, rejim va kanal", async () => {
  const scripts = await import("../src/secretary/scripts.js");
  const secretary = await import("../src/secretary/service.js");
  scripts.save({ title: "Narx", keywords: "narx, necha pul", body: "Narxlar: 100 000 so'm", mode: "exact", channels: ["tg_user"] });
  scripts.save({ title: "Manzil", keywords: "manzil", body: "Chilonzorda joylashganmiz", mode: "ai", channels: [] });
  assert.equal(scripts.match("Narxi qancha?", "tg_user").title, "Narx");
  assert.equal(scripts.match("bu NECHA PUL turadi", "tg_user").title, "Narx");
  assert.equal(scripts.match("narxi qancha", "ig_dm"), null);
  assert.equal(scripts.match("salom", "tg_user"), null);
  assert.equal(await secretary.reply("tg_user", "1", "narxlar qanaqa?", "Ali", { useAi: false }), "Narxlar: 100 000 so'm");
  assert.equal(await secretary.reply("tg_user", "1", "manzil qayerda", "Ali", { useAi: false }), null);
  assert.ok(scripts.aiContext("ig_dm").includes("Chilonzor"));
});

await test("avto-xabarlar: jadval hisobi", async () => {
  const userbot = await import("../src/userbot/index.js");
  const at = (h, mi, d = 10) => publisher.zonedToDate(2026, 12, d, h, mi);
  const daily = { enabled: 1, kind: "daily", time: "09:00", weekdays: "", created_at: at(8, 0).toISOString(), last_run: null };
  assert.equal(userbot.isDue(daily, at(8, 59)), false);
  assert.equal(userbot.isDue(daily, at(9, 0)), true);
  assert.equal(userbot.isDue({ ...daily, last_run: at(9, 0).toISOString() }, at(9, 5)), false);
  assert.equal(userbot.isDue({ ...daily, created_at: at(10, 0).toISOString() }, at(10, 1)), false); // yaratilgandan oldingi vaqt
  assert.equal(userbot.isDue(daily, at(16, 0)), false); // 6 soatdan ortiq kechikkan
  // 2026-12-10 — payshanba (4)
  assert.equal(userbot.isDue({ ...daily, kind: "weekly", weekdays: "1,4" }, at(9, 1)), true);
  assert.equal(userbot.isDue({ ...daily, kind: "weekly", weekdays: "1,5" }, at(9, 1)), false);
  const once = { enabled: 1, kind: "once", run_at: at(12, 0).toISOString(), created_at: at(8, 0).toISOString(), last_run: null };
  assert.equal(userbot.isDue(once, at(11, 59)), false);
  assert.equal(userbot.isDue(once, at(12, 0)), true);
  assert.equal(userbot.nextRun({ ...daily, kind: "weekly", weekdays: "1" }, at(10, 0)).toISOString(), at(9, 0, 14).toISOString());
});

db.closeDb();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} ta tekshiruv o'tdi`);
