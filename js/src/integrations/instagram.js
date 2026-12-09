// Instagram Graph API (Instagram Login API, graph.instagram.com)
import { ConfigError } from "../ai/errors.js";
import * as settings from "../settings.js";

const BASE = "https://graph.instagram.com";

export class InstagramError extends Error {}

function cfg() {
  const token = settings.get("ig_access_token");
  const uid = settings.get("ig_user_id");
  if (!token || !uid) throw new ConfigError("Instagram ulanmagan (IG user id va access token kerak).");
  return { token, uid, ver: settings.get("ig_api_version") || "v21.0" };
}

async function request(method, apiPath, { params = {}, json } = {}) {
  const { token, ver } = cfg();
  const url = new URL(`${BASE}/${ver}/${apiPath.replace(/^\/+/, "")}`);
  for (const [k, v] of Object.entries({ ...params, access_token: token })) url.searchParams.set(k, v);
  const resp = await fetch(url, {
    method,
    headers: json ? { "Content-Type": "application/json" } : undefined,
    body: json ? JSON.stringify(json) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const raw = await resp.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = { raw };
  }
  if (!resp.ok || data.error) {
    const msg = typeof data.error === "object" ? data.error.message : raw.slice(0, 300);
    throw new InstagramError(`Instagram API xatosi (${resp.status}): ${msg}`);
  }
  return data;
}

export const getMe = () => request("GET", "me", { params: { fields: "user_id,username" } });

export const sendDm = (recipientId, text) =>
  request("POST", `${cfg().uid}/messages`, {
    json: { recipient: { id: recipientId }, message: { text: text.slice(0, 1000) } },
  });

export const replyComment = (commentId, text) =>
  request("POST", `${commentId}/replies`, { params: { message: text.slice(0, 2000) } });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Rasm yoki Reels joylaydi. mediaUrl internetdan ochiladigan bo'lishi shart. */
export async function publish(mediaUrl, caption, mediaType) {
  const { uid } = cfg();
  const payload = { caption: caption.slice(0, 2200) };
  if (mediaType === "video") Object.assign(payload, { media_type: "REELS", video_url: mediaUrl });
  else payload.image_url = mediaUrl;
  const container = await request("POST", `${uid}/media`, { json: payload });

  // Konteyner tayyor bo'lishini kutamiz (video uchun bir necha daqiqa olishi mumkin)
  let ready = false;
  for (let i = 0; i < 60; i++) {
    const status = await request("GET", container.id, { params: { fields: "status_code" } });
    const code = status.status_code;
    if (!code || code === "FINISHED") {
      ready = true;
      break;
    }
    if (code === "ERROR" || code === "EXPIRED") throw new InstagramError(`Instagram media qayta ishlanmadi: ${code}`);
    await sleep(10_000);
  }
  if (!ready) throw new InstagramError("Instagram media tayyorlanishi juda uzoq davom etdi");

  const result = await request("POST", `${uid}/media_publish`, { json: { creation_id: container.id } });
  return result.id || "";
}
