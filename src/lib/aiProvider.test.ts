// aiProvider.ts 自检：node --experimental-strip-types src/lib/aiProvider.test.ts
//
// 守住 OpenCode Go 的三条边界：
// 1. 只对官方 HTTPS origin + 精确 path 生效（防相似域/非 Go 端点拿到会话 ID）。
// 2. 生成与验连请求都带真实 User-Agent 和会话 ID，普通提供方的请求头保持原样。
// 3. 会话 ID 在同一会话内稳定，且不是空值。
import assert from "node:assert";
import {
  buildChatRequest,
  buildModelsRequest,
  isOpenCodeGoBaseUrl,
  normalizeBaseUrl,
  openCodeGoSessionId,
  openCodeGoUserAgent,
} from "./aiProvider.ts";

const eq = (actual: unknown, expected: unknown, what: string) =>
  assert.deepStrictEqual(actual, expected, what);

const GO = "https://opencode.ai/inference/go/openai/v1";
const UA = openCodeGoUserAgent("0.5.5");

// ---- URL 边界：只认官方入口 ----
const accepted = [
  GO,
  `${GO}/`,
  `${GO}///`,
  "https://opencode.ai:443/inference/go/openai/v1", // 默认端口会被 URL 规范化掉
  `  ${GO}  `,
  "https://OPENCODE.AI/inference/go/openai/v1", // 主机名大小写不敏感
];
for (const url of accepted) {
  assert.strictEqual(isOpenCodeGoBaseUrl(url), true, `应识别为 Go：${url}`);
}

const rejected = [
  "http://opencode.ai/inference/go/openai/v1",
  "https://opencode.ai/inference/go/openai",
  "https://opencode.ai/inference/go/openai/v2",
  "https://opencode.ai/inference/go/openai/v1/extra",
  "https://opencode.ai/inference/go/openai/V1",
  "https://api.opencode.ai/inference/go/openai/v1",
  "https://opencode.ai.evil.com/inference/go/openai/v1",
  "https://opencode.ai@evil.com/inference/go/openai/v1",
  "https://opencode.ai:8443/inference/go/openai/v1",
  "https://opencode.ai/inference/go/openai/v1?x=1",
  "https://opencode.ai/inference/go/openai/v1#x",
  "https://user:secret@opencode.ai/inference/go/openai/v1",
  "https://opencode.ai/inference/go/openai/v1/../v2",
  "not a url",
  "",
];
for (const url of rejected) {
  assert.strictEqual(isOpenCodeGoBaseUrl(url), false, `不应识别为 Go：${url}`);
}

// ---- Base URL 归一化 ----
eq(normalizeBaseUrl(`${GO}/`), GO, "去掉结尾斜杠");
eq(normalizeBaseUrl(`  ${GO}//  `), GO, "去空白与多余斜杠");

// ---- 会话 ID 稳定且形态合法 ----
const sid = openCodeGoSessionId();
assert.strictEqual(openCodeGoSessionId(), sid, "同一会话内 ID 稳定");
assert.match(
  sid,
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  "会话 ID 是 UUID v4",
);

// ---- Go 生成请求：UA + 会话 + 正常 OpenAI 字段 ----
const goChat = buildChatRequest(GO, "sk-test", "  ", "sys", "usr", UA);
eq(goChat.url, `${GO}/chat/completions`, "生成 URL");
eq(goChat.headers["Content-Type"], "application/json", "JSON Content-Type");
eq(goChat.headers.Authorization, "Bearer sk-test", "Authorization");
eq(goChat.headers["User-Agent"], "git-zen/0.5.5", "真实客户端标识");
eq(goChat.headers["x-opencode-session"], sid, "生成请求带会话 ID");
const goChat2 = buildChatRequest(GO, "sk-test", "m", "s", "u", UA);
eq(
  goChat2.headers["x-opencode-session"],
  sid,
  "连续生成请求共用同一会话 ID",
);
const body = JSON.parse(goChat.body ?? "{}");
eq(body.model, "gpt-4o-mini", "模型留空时回退默认值");
eq(body.messages, [
  { role: "system", content: "sys" },
  { role: "user", content: "usr" },
], "消息结构");
eq(body.temperature, 0.7, "temperature 保持原值");

// 结尾斜杠的 Base URL 拼出的接口地址不重复斜杠
eq(
  buildChatRequest(`${GO}/`, "sk-test", "m", "s", "u", UA).url,
  `${GO}/chat/completions`,
  "结尾斜杠兼容",
);

// ---- Go 验连（若发 /models 也走共享层）同样带会话头 ----
const goModels = buildModelsRequest(GO, "sk-test", UA);
eq(goModels.url, `${GO}/models`, "models URL");
eq(goModels.headers["x-opencode-session"], sid, "共享层带会话 ID");
eq(goModels.headers["User-Agent"], UA, "共享层带客户端标识");

// ---- 普通提供方：请求头保持原样 ----
const openai = buildChatRequest(
  "https://api.openai.com/v1",
  "sk-openai",
  "",
  "s",
  "u",
  "",
);
eq(openai.url, "https://api.openai.com/v1/chat/completions", "普通生成 URL");
eq(
  openai.headers,
  {
    "Content-Type": "application/json",
    Authorization: "Bearer sk-openai",
  },
  "普通提供方不多任何头",
);

const noKey = buildChatRequest(
  "http://localhost:11434/v1",
  "",
  "",
  "s",
  "u",
  "",
);
eq(
  noKey.headers,
  { "Content-Type": "application/json" },
  "本地无 Key 时不带 Authorization",
);

const openaiModels = buildModelsRequest("https://api.openai.com/v1", "sk-openai");
eq(
  openaiModels.headers,
  { Authorization: "Bearer sk-openai" },
  "普通验连请求头保持原样（无 Content-Type / UA / 会话）",
);

eq(openCodeGoUserAgent(""), "git-zen/0.0.0", "版本缺失时仍有可读标识");

console.log("aiProvider.test.ts 全部通过");
