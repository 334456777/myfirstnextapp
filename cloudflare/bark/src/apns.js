const TOPIC = "me.fin.bark";
const WATCH_TOPIC = "me.fin.bark.watch";
const KEY_ID = "LH4T9V5U4R";
const TEAM_ID = "5U8LBRXG3A";
const HOST = "https://api.push.apple.com";
const TOKEN_TTL_S = 50 * 60; // Apple 要求 20–60 分钟换一次

const b64url = (bytes) =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const encodeJson = (value) => b64url(new TextEncoder().encode(JSON.stringify(value)));

export async function signToken(pem, iat) {
  const der = Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const input = `${encodeJson({ alg: "ES256", kid: KEY_ID })}.${encodeJson({ iss: TEAM_ID, iat })}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(input));
  return `${input}.${b64url(new Uint8Array(sig))}`;
}

let cached; // { value, iat }
async function providerToken(env) {
  const now = Math.floor(Date.now() / 1000);
  if (cached && now - cached.iat < TOKEN_TTL_S) return cached.value;
  const row = await env.DB.prepare("SELECT value, updated_at FROM meta WHERE name = 'apns_token'").first();
  if (row && now - row.updated_at < TOKEN_TTL_S) {
    cached = { value: row.value, iat: row.updated_at };
    return cached.value;
  }
  const value = await signToken(env.APNS_PRIVATE_KEY, now);
  await env.DB.prepare(
    "INSERT INTO meta (name, value, updated_at) VALUES ('apns_token', ?1, ?2) " +
      "ON CONFLICT(name) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  )
    .bind(value, now)
    .run();
  cached = { value, iat: now };
  return value;
}

const isDelete = (msg) => msg.ext.delete === "1" || msg.ext.delete === 1;

export function buildPayload(msg) {
  const aps = { "mutable-content": 1 };
  if (isDelete(msg)) {
    aps["content-available"] = 1;
  } else {
    const alert = {};
    if (msg.title) alert.title = msg.title;
    if (msg.subtitle) alert.subtitle = msg.subtitle;
    if (msg.body) alert.body = msg.body;
    aps.alert = alert;
    aps.sound = msg.sound;
    aps.category = "myNotificationCategory";
    if (msg.ext.group !== undefined) aps["thread-id"] = String(msg.ext.group);
  }
  const payload = {};
  for (const [k, v] of Object.entries(msg.ext)) {
    const name = k.toLowerCase();
    if (name === "aps") continue;
    payload[name] = v !== null && typeof v === "object" ? JSON.stringify(v) : String(v);
  }
  return { ...payload, aps };
}

/** 返回 { status, reason }；status 200 表示 Apple 已接收 */
export async function sendToApns(env, device, msg) {
  const headers = {
    authorization: `bearer ${await providerToken(env)}`,
    "apns-topic": device.type === "watchos" ? WATCH_TOPIC : TOPIC,
    "apns-push-type": isDelete(msg) ? "background" : "alert",
    "apns-expiration": String(Math.floor(Date.now() / 1000) + 86400),
    "content-type": "application/json",
  };
  if (msg.id) headers["apns-collapse-id"] = msg.id;
  const res = await fetch(`${HOST}/3/device/${encodeURIComponent(device.token)}`, {
    method: "POST",
    headers,
    body: JSON.stringify(buildPayload(msg)),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 200) {
    await res.body?.cancel();
    return { status: 200, reason: "" };
  }
  const reason = await res.json().then((b) => b.reason, () => "");
  if (reason === "ExpiredProviderToken" || reason === "InvalidProviderToken") {
    cached = undefined;
    await env.DB.prepare("DELETE FROM meta WHERE name = 'apns_token'").run();
  }
  return { status: res.status, reason: reason || `HTTP ${res.status}` };
}
