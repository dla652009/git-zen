// AI 请求的纯函数部分：URL 归一化、OpenCode Go 判定、请求头与请求体组装。
// 放在 lib/ 是为了脱离 Tauri 环境做自检；真实网络请求仍由 ai.ts 的 aiFetch 发出。
// 提示词不在这里，统一由 ai.ts 的 AI_PROMPTS 传入。

/** OpenCode Go 的官方 OpenAI 兼容入口（文档：https://opencode.ai/docs/console/go/） */
export const OPENCODE_GO_ORIGIN = "https://opencode.ai";
export const OPENCODE_GO_PATH = "/inference/go/openai/v1";

/**
 * 只认 HTTPS + 精确 origin + 精确 path，结尾斜杠可有可无。
 * 不能用 includes 之类的模糊判断：`opencode.ai.evil.com`、`/inference/go/openai/v1-foo`
 * 都会命中；命中后我们会把会话 ID 发过去，等于把自己的标识泄露给别的服务。
 */
export function isOpenCodeGoBaseUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  if (u.hostname !== "opencode.ai") return false;
  // 显式 :443 会被 URL 规范化为空端口；其余端口不是官方入口
  if (u.port !== "") return false;
  if (u.username || u.password) return false;
  if (u.search || u.hash) return false;
  return u.pathname.replace(/\/+$/, "") === OPENCODE_GO_PATH;
}

/** Base URL 统一去掉两端空白与结尾斜杠，再拼接口路径 */
export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function randomSessionId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// 每个应用会话一个 ID：同一会话内所有 Go 请求共用，重启后重新生成。
// 文档要求会话稳定，但没要求持久化；存 localStorage 反而会多一份可追踪标识。
let openCodeSession = "";
export function openCodeGoSessionId(): string {
  if (!openCodeSession) openCodeSession = randomSessionId();
  return openCodeSession;
}

/** 真实的客户端标识（不是伪装成 OpenCode） */
export function openCodeGoUserAgent(version: string): string {
  const v = version.trim() || "0.0.0";
  return `git-zen/${v}`;
}

export interface AiHttpRequest {
  url: string;
  headers: Record<string, string>;
  body?: string;
}

/**
 * 共享请求头。普通提供方保持原样（只加 Content-Type / Authorization）；
 * 只有 OpenCode Go 额外带会话 ID 与自己的 User-Agent。
 */
export function buildAiHeaders(
  baseUrl: string,
  apiKey: string,
  userAgent: string,
  json: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (json) headers["Content-Type"] = "application/json";
  if (apiKey.trim()) headers.Authorization = `Bearer ${apiKey}`;
  if (isOpenCodeGoBaseUrl(baseUrl)) {
    headers["User-Agent"] = userAgent;
    headers["x-opencode-session"] = openCodeGoSessionId();
  }
  return headers;
}

export function buildChatRequest(
  baseUrl: string,
  apiKey: string,
  model: string,
  system: string,
  user: string,
  userAgent: string,
): AiHttpRequest {
  return {
    url: `${normalizeBaseUrl(baseUrl)}/chat/completions`,
    headers: buildAiHeaders(baseUrl, apiKey, userAgent, true),
    body: JSON.stringify({
      model: model.trim() || "gpt-4o-mini",
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0.7,
    }),
  };
}

export function buildModelsRequest(
  baseUrl: string,
  apiKey: string,
  userAgent = "",
): AiHttpRequest {
  return {
    url: `${normalizeBaseUrl(baseUrl)}/models`,
    headers: buildAiHeaders(baseUrl, apiKey, userAgent, false),
  };
}

