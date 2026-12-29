import { countDevices, deviceByKey, saveDevice } from "./db.js";
import { handleMcp } from "./mcp.js";
import { push } from "./push.js";

const VERSION = "v2.3.5-workers";
const now = () => Math.floor(Date.now() / 1000);
const reply = (code, message, data) =>
  Response.json({ code, message, ...(data === undefined ? {} : { data }), timestamp: now() }, { status: code });
const success = (data) => reply(200, "success", data);

/** 与 Go 的 url.QueryUnescape 一致：+ 是空格，坏的 % 转义报错 */
const unescape = (s) => decodeURIComponent(s.replaceAll("+", " "));

function pathParams(segments) {
  const names = [["device_key"], ["device_key", "body"], ["device_key", "title", "body"], ["device_key", "title", "subtitle", "body"]][
    segments.length - 1
  ];
  return Object.fromEntries(segments.map((s, i) => [names[i], names[i] === "device_key" ? s : unescape(s)]));
}

async function formFields(request) {
  const type = (request.headers.get("content-type") || "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded") && !type.startsWith("multipart/form-data")) return [];
  const multipart = type.startsWith("multipart/");
  const out = [];
  for (const [k, v] of await request.formData()) if (typeof v === "string") out.push([multipart ? k : k.toLowerCase(), v]);
  return out;
}

const isJson = (request) => /^application\/([\w.-]+\+)?json/i.test(request.headers.get("content-type") || "");

async function doPush(request, env, url, segments) {
  const query = [...url.searchParams].map(([k, v]) => [k.toLowerCase(), v]);
  let fromPath;
  try {
    fromPath = segments ? pathParams(segments) : {};
  } catch (err) {
    return reply(400, `url path parse failed: ${err.message}`);
  }

  if (!isJson(request)) {
    let form;
    try {
      form = await formFields(request);
    } catch (err) {
      return reply(400, `request bind failed: ${err.message}`);
    }
    const [code, err] = await push(env, { ...Object.fromEntries(query), ...Object.fromEntries(form), ...fromPath });
    return err ? reply(code, err) : success();
  }

  let body = {};
  const raw = await request.text();
  if (raw.trim()) {
    try {
      body = JSON.parse(raw);
    } catch (err) {
      return reply(400, `request bind failed: ${err.message}`);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return reply(400, "request bind failed: expected a JSON object");
  }
  const params = { ...body, ...Object.fromEntries(query), ...fromPath };
  const keys = params.device_keys;
  delete params.device_keys;
  let deviceKeys = [];
  if (typeof keys === "string") deviceKeys = keys.split(",");
  else if (Array.isArray(keys)) deviceKeys = keys.map(String);
  else if (keys !== undefined) return reply(400, "invalid type for device_keys");

  if (deviceKeys.length === 0) {
    const [code, err] = await push(env, params);
    return err ? reply(code, err) : success();
  }
  return success(
    await Promise.all(
      deviceKeys.map(async (device_key) => {
        const [code, err] = await push(env, { ...params, device_key });
        return { code, device_key, ...(err ? { message: err } : {}) };
      }),
    ),
  );
}

async function doRegister(request, env, url) {
  let info;
  try {
    if (request.method === "GET") info = Object.fromEntries(url.searchParams);
    else if (isJson(request)) info = await request.json();
    else info = Object.fromEntries(await formFields(request));
  } catch (err) {
    return reply(400, `request bind failed: ${err.message}`);
  }
  const key = info.device_key || info.key || "";
  const token = info.device_token || info.devicetoken || "";
  if (!token) return reply(400, "device token is empty");
  if (typeof token !== "string" || token.length > 160) return reply(400, "device token is invalid");
  const type = String(info.device_type || "ios").toLowerCase();
  if (type !== "ios" && type !== "watchos") return reply(400, `invalid device type: ${info.device_type}`);
  const saved = await saveDevice(env.DB, String(key), token, type);
  return success({ key: saved, device_key: saved, device_token: token, device_type: type });
}

async function route(request, env) {
  const url = new URL(request.url);
  const method = request.method === "HEAD" ? "GET" : request.method;
  const segments = url.pathname.split("/").filter(Boolean);
  const first = (segments[0] || "").toLowerCase();
  const ok = () => new Response("ok", { headers: { "Content-Type": "text/plain; charset=utf-8" } });

  if (first === "mcp" && segments.length <= 2) {
    return handleMcp(request, segments[1], VERSION, (params) => push(env, params));
  }
  if (method === "GET") {
    if (segments.length === 0) return ok();
    if (segments.length === 1) {
      if (first === "ping") return reply(200, "pong");
      if (first === "healthz") return ok();
      if (first === "info") {
        return Response.json({
          version: VERSION,
          build: "",
          arch: "cloudflare/workers",
          commit: "",
          devices: await countDevices(env.DB),
        });
      }
      if (first === "register") return doRegister(request, env, url);
    }
    if (segments.length === 2 && first === "register") {
      try {
        await deviceByKey(env.DB, segments[1]);
        return success();
      } catch (err) {
        return reply(400, err.message);
      }
    }
  }
  if (method === "POST" && segments.length === 1) {
    if (first === "register") return doRegister(request, env, url);
    if (first === "push") return doPush(request, env, url, null);
  }
  if ((method === "GET" || method === "POST") && segments.length >= 1 && segments.length <= 4) {
    return doPush(request, env, url, segments);
  }
  return reply(404, `Cannot ${request.method} ${url.pathname}`);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS" && request.headers.has("access-control-request-method")) {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET,POST,HEAD,PUT,DELETE,PATCH",
          ...(request.headers.has("access-control-request-headers")
            ? { "Access-Control-Allow-Headers": request.headers.get("access-control-request-headers") }
            : {}),
        },
      });
    }
    let response;
    try {
      response = await route(request, env);
    } catch (err) {
      console.error(err);
      response = reply(500, "Internal server error");
    }
    if (request.headers.has("origin")) {
      response = new Response(response.body, response);
      response.headers.set("Access-Control-Allow-Origin", "*");
    }
    return response;
  },
};
