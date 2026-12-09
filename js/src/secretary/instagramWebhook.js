// Instagram webhook: direct xabarlar va kommentlarga sekretar javobi.
import crypto from "node:crypto";

import express from "express";

import * as instagram from "../integrations/instagram.js";
import * as settings from "../settings.js";
import * as secretary from "./service.js";

const seen = new Set(); // Meta bir xil hodisani qayta yuborishi mumkin
function alreadySeen(id) {
  if (!id) return false;
  if (seen.has(id)) return true;
  seen.add(id);
  if (seen.size > 2000) seen.delete(seen.values().next().value);
  return false;
}

export const router = express.Router();

router.get("/webhooks/instagram", (req, res) => {
  const q = req.query;
  if (q["hub.mode"] === "subscribe" && q["hub.verify_token"] === settings.get("ig_verify_token")) {
    return res.type("text").send(String(q["hub.challenge"] ?? ""));
  }
  res.status(403).type("text").send("forbidden");
});

router.post("/webhooks/instagram", express.raw({ type: "*/*", limit: "2mb" }), (req, res) => {
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const secret = settings.get("ig_app_secret");
  if (!secret) {
    // Imzosiz so'rovlarni qabul qilsak, istalgan odam soxta hodisa yuborib javob yozdira oladi
    console.warn("Instagram webhook rad etildi: Meta App Secret kiritilmagan");
    return res.status(403).type("text").send("app secret not configured");
  }
  const expected = Buffer.from("sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex"));
  const given = Buffer.from(req.get("X-Hub-Signature-256") || "");
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    return res.status(403).type("text").send("bad signature");
  }
  let data;
  try {
    data = JSON.parse(body.toString("utf8"));
  } catch {
    return res.status(400).type("text").send("bad json");
  }
  res.type("text").send("ok");
  handleEvent(data).catch((e) => console.error("Instagram hodisasi xatosi:", e));
});

async function handleEvent(data) {
  const ownId = settings.get("ig_user_id");
  for (const entry of data.entry || []) {
    const myIds = new Set([ownId, String(entry.id ?? "")].filter(Boolean));

    // Direct xabarlar
    for (const ev of entry.messaging || []) {
      const msg = ev.message || {};
      const sender = String(ev.sender?.id ?? "");
      if (msg.is_echo || !msg.text || myIds.has(sender)) continue;
      if (alreadySeen(msg.mid) || !settings.getBool("sec_ig_dm")) continue;
      try {
        const answer = await secretary.reply("ig_dm", sender, msg.text);
        if (answer) await instagram.sendDm(sender, answer);
      } catch (e) {
        console.error("Instagram DM javobida xato:", e);
      }
    }

    // Kommentlar
    for (const change of entry.changes || []) {
      if (!["comments", "live_comments"].includes(change.field)) continue;
      const val = change.value || {};
      const author = val.from || {};
      const commentId = String(val.id ?? "");
      if (!commentId || !val.text || myIds.has(String(author.id ?? ""))) continue;
      if (val.parent_id) continue; // boshqa kommentga javoblarni o'tkazib yuboramiz
      if (alreadySeen(commentId) || !settings.getBool("sec_ig_comments")) continue;
      try {
        const answer = await secretary.reply("ig_comment", commentId, val.text, author.username || "");
        if (answer) await instagram.replyComment(commentId, answer);
      } catch (e) {
        console.error("Instagram komment javobida xato:", e);
      }
    }
  }
}
