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
const test = (name, fn) => {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
};

db.initDb();
settings.load();
users.load();

test("SECRET_KEY yaratiladi va saqlanadi", () => {
  assert.ok(config.SECRET_KEY.length > 40);
  assert.equal(fs.readFileSync(path.join(tmp, "secret_key"), "utf8"), config.SECRET_KEY);
});

test("vaqtni o'qish: to'g'ri formatlar", () => {
  for (const s of ["18:30", "09.12 18:30", "2027-01-05 10:00", "+30m", "+2h"]) assert.ok(publisher.parseTime(s), s);
});

test("vaqtni o'qish: mavjud bo'lmagan sanalar null", () => {
  for (const s of ["35.12 18:30", "25:00", "12:99", "2026-02-30 10:00", "31/02 10:00", "salom", ""]) {
    assert.equal(publisher.parseTime(s), null, s);
  }
});

test("Toshkent vaqti UTC ga to'g'ri o'giriladi (+05:00)", () => {
  assert.equal(publisher.zonedToDate(2027, 1, 5, 10, 0).toISOString(), "2027-01-05T05:00:00.000Z");
});

test("splitText 4000 belgidan bo'ladi", () => {
  const chunks = splitText("a\n".repeat(5000));
  assert.ok(chunks.length > 1 && chunks.every((c) => c.length <= 4000));
  assert.deepEqual(splitText(""), ["—"]);
});

test("sozlamalar: DB -> env -> default", () => {
  assert.equal(settings.get("openai_model"), "gpt-4.1-mini");
  settings.set("openai_model", "x");
  assert.equal(settings.get("openai_model"), "x");
  assert.equal(settings.getBool("sec_ig_dm"), true);
});

test("ruxsatlar: so'rov, berish, olish", () => {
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

test("navbat: yaratish, bekor qilish, qayta urinish", () => {
  const id = publisher.createPost({ text: "salom", targets: ["telegram"], publishAt: new Date() });
  assert.equal(publisher.getPost(id).status, "scheduled");
  assert.equal(publisher.cancel(id), true);
  assert.equal(publisher.cancel(id), false);
  db.run("UPDATE posts SET status='failed' WHERE id=?", id);
  assert.equal(publisher.retry(id), true);
});

test("validatsiya: Instagram media va ulanishsiz rad etiladi", () => {
  const problems = publisher.validate(null, ["telegram", "instagram"]);
  assert.ok(problems.length >= 3);
});

db.closeDb();
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n${passed} ta tekshiruv o'tdi`);
