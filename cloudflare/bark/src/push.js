import { sendToApns } from "./apns.js";
import { deviceByKey } from "./db.js";

const isPlainObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

export function buildMessage(params) {
  const msg = { id: "", deviceKey: "", title: "", subtitle: "", body: "", sound: "1107", ext: {} };
  for (const [key, val] of Object.entries(params)) {
    if (typeof val === "string") {
      const k = key.toLowerCase();
      if (k === "id") {
        msg.id = val;
        msg.ext.id = val;
      } else if (k === "device_key") msg.deviceKey = val;
      else if (k === "title" || k === "subtitle" || k === "body") msg[k] = val;
      else if (k === "sound") msg.sound = val.endsWith(".caf") ? val : `${val}.caf`;
      else msg.ext[k] = val;
    } else if (isPlainObject(val)) Object.assign(msg.ext, val);
    else msg.ext[key] = val;
  }
  if (!msg.title && !msg.subtitle && !msg.body) msg.body = "Empty Message";
  return msg;
}

/** 返回 [HTTP 状态码, 错误信息或 null] */
export async function push(env, params, send = sendToApns) {
  const msg = buildMessage(params);
  if (!msg.deviceKey) return [400, "device key is empty"];
  let device;
  try {
    device = await deviceByKey(env.DB, msg.deviceKey);
  } catch (err) {
    return [400, `failed to get device token: ${err.message}`];
  }
  let result;
  try {
    result = await send(env, device, msg);
  } catch (err) {
    return [500, `push failed: ${err.message}`];
  }
  if (result.status === 200) return [200, null];
  // token 已失效：清空，设备重新注册后会补上
  if (result.status === 410 || (result.status === 400 && result.reason.includes("BadDeviceToken"))) {
    await env.DB.prepare("UPDATE device SET token = '' WHERE key = ?1").bind(msg.deviceKey).run();
  }
  return [500, `push failed: ${result.reason}`];
}
