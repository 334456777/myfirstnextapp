// 无状态的 MCP（Streamable HTTP，只回 JSON，不开 SSE），只有一个 notify 工具
const S = (description, extra) => ({ type: "string", description, ...extra });
const N = (description, extra) => ({ type: "number", description, ...extra });
const PROPS = {
  title: S("Notification title"),
  subtitle: S("Notification subtitle"),
  body: S("Notification content"),
  markdown: S("Basic Markdown notification content. Overrides body."),
  level: S("Notification level", { enum: ["critical", "active", "timeSensitive", "passive"] }),
  volume: N("Alert volume for important notification", { default: 5, minimum: 0, maximum: 10 }),
  badge: N("Badge number"),
  call: S("Set to '1' to repeat the notification ringtone"),
  sound: S("Notification sound"),
  icon: S("Notification icon URL"),
  image: S("Notification image URL"),
  group: S("Notification group"),
  isArchive: S("Set to '1' to save the notification or any other value to skip saving"),
  ttl: N("Time to live in seconds for archived messages; expired items are automatically deleted"),
  url: S("Click action URL"),
  copy: S("Text to copy on copy action"),
};
const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export async function handleMcp(request, urlKey, version, push) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  let msg;
  try {
    msg = await request.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  if (!msg || typeof msg !== "object" || Array.isArray(msg) || typeof msg.method !== "string") {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } }, { status: 400 });
  }
  if (msg.id === undefined) return new Response(null, { status: 202 }); // 通知
  const reply = (result) => Response.json({ jsonrpc: "2.0", id: msg.id, result });
  const fail = (code, message) => Response.json({ jsonrpc: "2.0", id: msg.id, error: { code, message } });
  const toolResult = (text, isError = false) => reply({ content: [{ type: "text", text }], ...(isError ? { isError } : {}) });

  switch (msg.method) {
    case "initialize": {
      const asked = msg.params?.protocolVersion;
      return reply({
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: urlKey ? "Bark MCP Server (Specific)" : "Bark MCP Server", version },
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({
        tools: [
          {
            name: "notify",
            description: "Send a notification to a device via Bark",
            inputSchema: {
              type: "object",
              properties: urlKey ? PROPS : { ...PROPS, device_key: S("Device Key") },
              ...(urlKey ? {} : { required: ["device_key"] }),
            },
          },
        ],
      });
    case "tools/call": {
      if (msg.params?.name !== "notify") return fail(-32602, `tool '${msg.params?.name}' not found`);
      const args = msg.params.arguments;
      if (!args || typeof args !== "object" || Array.isArray(args)) return toolResult("Invalid arguments format", true);
      const deviceKey = urlKey || (typeof args.device_key === "string" ? args.device_key : "");
      if (!deviceKey) return toolResult("device_key is required", true);
      const [code, err] = await push({ ...args, device_key: deviceKey });
      return err
        ? toolResult(`Failed to send notification: ${err} (code ${code})`, true)
        : toolResult("Notification sent successfully");
    }
    default:
      return fail(-32601, `Method ${msg.method} not found`);
  }
}
