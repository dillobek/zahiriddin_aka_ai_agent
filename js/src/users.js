// Botdan foydalanish ruxsatlari.
// Rollar: admin — hamma narsa; user — agentlar va kontent joylash.
// .env dagi ADMIN_IDS — har doim admin (paneldan o'chirib bo'lmaydi).
import { ADMIN_IDS } from "./config.js";
import * as db from "./db.js";

export const ROLE_NAMES = { admin: "Admin", user: "Foydalanuvchi" };
export const STATUS_NAMES = { pending: "So'rov yubordi", active: "Ruxsat bor", blocked: "Ruxsat olingan" };

const cache = new Map();

export function load() {
  cache.clear();
  for (const row of db.all("SELECT * FROM users")) cache.set(Number(row.tg_id), row);
}

export const isOwner = (id) => ADMIN_IDS.has(Number(id));
export const get = (id) => cache.get(Number(id)) ?? null;

export function isAllowed(id) {
  if (isOwner(id)) return true;
  return get(id)?.status === "active";
}

export function isAdmin(id) {
  if (isOwner(id)) return true;
  const u = get(id);
  return u?.status === "active" && u.role === "admin";
}

export function adminIds() {
  const ids = new Set(ADMIN_IDS);
  for (const [id, u] of cache) if (u.status === "active" && u.role === "admin") ids.add(id);
  return [...ids];
}

const ALLOWED_FIELDS = new Set(["full_name", "username", "role", "status", "note"]);

function save(id, fields) {
  id = Number(id);
  const now = db.nowIso();
  const keys = Object.keys(fields).filter((k) => ALLOWED_FIELDS.has(k));
  if (cache.has(id)) {
    const sets = keys.map((k) => `${k}=?`).join(", ");
    db.run(`UPDATE users SET ${sets}, updated_at=? WHERE tg_id=?`, ...keys.map((k) => fields[k]), now, id);
  } else {
    const data = { full_name: "", username: "", role: "user", status: "pending", note: "", ...fields };
    db.run(
      "INSERT INTO users(tg_id, full_name, username, role, status, note, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?)",
      id, data.full_name, data.username, data.role, data.status, data.note, now, now,
    );
  }
  cache.set(id, db.get("SELECT * FROM users WHERE tg_id=?", id));
}

/** Ruxsatsiz foydalanuvchi botga yozganda. Yangi so'rov bo'lsa true. */
export function requestAccess(id, fullName, username) {
  const u = get(id);
  if (!u) {
    save(id, { full_name: fullName, username, status: "pending" });
    return true;
  }
  if (u.full_name !== fullName || u.username !== username) save(id, { full_name: fullName, username });
  return false;
}

export function grant(id, role = "user", note) {
  const fields = { status: "active", role: ROLE_NAMES[role] ? role : "user" };
  if (note !== undefined) fields.note = note;
  save(id, fields);
}

export const revoke = (id) => save(id, { status: "blocked" });

export function setRole(id, role) {
  if (ROLE_NAMES[role] && cache.has(Number(id))) save(id, { role });
}

export function remove(id) {
  db.run("DELETE FROM users WHERE tg_id=?", Number(id));
  cache.delete(Number(id));
}

export function listAll() {
  const order = { pending: 0, active: 1, blocked: 2 };
  return [...cache.values()].sort(
    (a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || a.created_at.localeCompare(b.created_at),
  );
}
