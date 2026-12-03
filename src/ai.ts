// M6 AI 能力统一入口：OpenAI 兼容 chat/completions，前端直调（tauri-plugin-http 放行跨域）。
// 约定：所有 AI 功能只读消费 diff/log 文本、产文本，不写工作区；一律经 aiComplete() 调用。
import { fetch, type ClientOptions } from "@tauri-apps/plugin-http";
import { readJsonObject } from "./lib/safeJson";
import {
  buildChatRequest,
  buildModelsRequest,
  isOpenCodeGoBaseUrl,
  openCodeGoUserAgent,
} from "./lib/aiProvider";
import { settings } from "./settings";
import { t } from "./i18n";

const TIMEOUT_MS = 30_000;

// 进行中的请求。用户关掉 AI 弹窗后请求没必要再跑满 30s，统一取消。
const inflight = new Set<AbortController>();
// 取消序号：abortAi() 递增。跨过取消点之后才失败的杂项错误（例如响应体读到一半被掐断）
// 同样算「用户取消」，否则关掉弹窗后还会冒出一个无意义的错误框。
let abortSeq = 0;

/** 用户主动取消（关弹窗）——UI 见到它应当静默，不要弹错误 */
export class AiAbortError extends Error {
  constructor(message = t("ai.cancelled")) {
    super(message);
    this.name = "AiAbortError";
  }
}

/** 是否是「用户主动取消」（与超时、网络失败区分开） */
export function isAbortError(e: unknown): boolean {
  return e instanceof Error && e.name === "AiAbortError";
}

/** 取消全部进行中的 AI 请求；没有请求时是安全 no-op */
export function abortAi(): void {
  abortSeq++;
  for (const c of inflight) c.abort();
  inflight.clear();
}

/** signal 一 abort 就立刻 reject——不等宿主 promise 自己结束（取消后它不保证会 settle） */
function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new AiAbortError());
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

/**
 * 统一发请求：超时与取消都真正走 AbortController（原来 TIMEOUT_MS 只是个标志位，
 * 请求本身会一直挂着）。超时抛超时错误、用户取消抛 AiAbortError，其余归为网络不通。
 */
async function aiFetch(
  url: string,
  init: RequestInit & ClientOptions,
  netMsg: string,
): Promise<Response> {
  const ac = new AbortController();
  inflight.add(ac);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, TIMEOUT_MS);
  try {
    return await abortable(fetch(url, { ...init, signal: ac.signal }), ac.signal);
  } catch (e) {
    if (ac.signal.aborted) {
      throw timedOut ? new Error(t("ai.timeout")) : new AiAbortError();
    }
    // 原始错误必须带出来：插件的 scope 拦截、DNS 失败、证书错误在界面上长得一模一样，
    // 统一替换成「网络不通」时根本无从定位（本地 Base URL 连不上就是这么被藏起来的）
    const raw = e instanceof Error ? e.message : String(e);
    if (/url not allowed on the configured scope/i.test(raw)) {
      throw new Error(t("ai.scopeBlocked", { msg: netMsg, raw }));
    }
    throw new Error(t("ai.networkWithDetail", { msg: netMsg, raw }));
  } finally {
    clearTimeout(timer);
    inflight.delete(ac);
  }
}

// diff 过长截断：模型上下文有限，二进制段已在后端剔除
export function clipForAI(text: string, maxChars = 16_000): string {
  if (text.length <= maxChars) return text;
  // 往回退到最近的换行：硬切会切在 hunk 中间，模型看到半行 diff 容易编出并不存在的改动；
  // 退到行边界最多损失一行。同时别把代理对（emoji 等）劈成两半，那会渲染成 U+FFFD。
  let cut = text.lastIndexOf("\n", maxChars);
  if (cut < maxChars - 2000) cut = maxChars; // 整段没有换行（超长单行）：只能硬切
  const head = text.slice(0, cut);
  const safe = /[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head;
  return `${safe}\n${AI_PROMPTS.truncated(text.length)}`;
}

function statusToText(status: number): string {
  switch (status) {
    case 401:
    case 403:
      return t("ai.http401");
    case 404:
      return t("ai.http404");
    case 429:
      return t("ai.http429");
    case 500:
    case 502:
    case 503:
      return t("ai.http5xx");
    default:
      return t("ai.httpOther", { status });
  }
}

/**
 * AI 不可用的原因；null = 可用。
 * 返回原因而不是 boolean：调用点大多要把「为什么不能用」说给用户听，
 * 「未配置」「已关闭」「缺 Key」三者的处置完全不同。
 */
export function aiUnavailableReason(): string | null {
  if (settings.aiEnabled !== "on") return t("ai.unavailable.off");
  if (!settings.aiBaseUrl.trim()) return t("ai.unavailable.noUrl");
  // 本地服务（Ollama / LM Studio）本来就不需要 Key
  if (!settings.aiApiKey.trim() && !settings.aiBaseUrl.includes("localhost")) {
    return t("ai.unavailable.noKey");
  }
  return null;
}

interface ChatOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  system: string;
  user: string;
}

// 非流式调用：部分模型/中转不支持 SSE，统一一次性返回 + 前端 Spinner
export async function aiComplete(
  system: string,
  user: string,
): Promise<string> {
  if (!settings.aiBaseUrl.trim()) throw new Error(t("ai.err.noBaseUrl"));
  return chatComplete({
    baseUrl: settings.aiBaseUrl,
    apiKey: settings.aiApiKey,
    model: settings.aiModel,
    system,
    user,
  });
}

// 显式传参的版本：设置页验连用的是草稿值，不能读已保存的 settings
async function chatComplete(o: ChatOptions): Promise<string> {
  // 先快照取消序号：后续若再引入 await，关窗后也不能把请求发出去
  const seq = abortSeq;
  const isGo = isOpenCodeGoBaseUrl(o.baseUrl);
  const userAgent = isGo ? openCodeGoUserAgent(__APP_VERSION__) : "";
  const req = buildChatRequest(
    o.baseUrl,
    o.apiKey,
    o.model,
    o.system,
    o.user,
    userAgent,
  );

  const res = await aiFetch(
    req.url,
    {
      method: "POST",
      headers: req.headers,
      body: req.body,
      // Go 的会话头只属于官方端点：禁止跟随重定向，避免被带到别的 origin 后仍带着它
      ...(isGo ? { maxRedirections: 0 } : {}),
    },
    t("ai.err.network"),
  );
  if (!res.ok) {
    // 把服务端返回的真实原因带出来（如 model not found / 配额不足），否则无法定位生成失败的原因
    const body = await res.text().catch(() => "");
    let detail = "";
    if (body) {
      try {
        const j = JSON.parse(body);
        detail = (j?.error?.message as string) ?? body.slice(0, 300);
      } catch {
        detail = body.slice(0, 300);
      }
    }
    // 取消会把错误响应体的读取掐断，这时别把「用户取消」报成 HTTP 失败
    if (seq !== abortSeq) throw new AiAbortError();
    throw new Error(t("ai.httpDetail", { msg: statusToText(res.status), detail }));
  }
  let data: { choices?: { message?: { content?: string } }[] };
  try {
    data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
  } catch {
    // 取消会把响应体流掐断，这不是「返回了坏内容」
    if (seq !== abortSeq) throw new AiAbortError();
    throw new Error(t("ai.err.badJson"));
  }
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) throw new Error(t("ai.err.empty"));
  return content;
}

// 设置保存时的轻量验通（显式传参，验的是草稿值不是已存值）
export async function aiVerify(
  baseUrl: string,
  apiKey: string,
  model = "",
): Promise<void> {
  // OpenCode Go 必须带会话头，GET /models 通过不代表生成接口可用；
  // 用草稿 Base URL/Key/模型发一次极短的真实生成，确认有文本返回。
  if (isOpenCodeGoBaseUrl(baseUrl)) {
    await chatComplete({
      baseUrl,
      apiKey,
      model,
      system: AI_PROMPTS.verify.system,
      user: AI_PROMPTS.verify.user,
    });
    return;
  }
  const req = buildModelsRequest(baseUrl, apiKey);
  const res = await aiFetch(
    req.url,
    { headers: req.headers },
    t("ai.err.verifyNetwork"),
  );
  if (!res.ok) throw new Error(statusToText(res.status));
}

// 功能点提示词集中在这
export const AI_PROMPTS = {
  /** diff 截断说明属于提示词内容（不是界面文案），放在这里一起豁免扫描 */
  truncated(total: number) {
    return `…（diff 过长已截断，原文共 ${total} 字符）`;
  },
  verify: {
    // 设置页「测试连接」在 OpenCode Go 上走真实生成：只验 /models 过不了会话头校验
    system: "你是连通性检测助手。只输出 ok，不要任何解释。",
    user: "ping",
  },
  commitMessage: {
    /** 用户消息里的中文脚手架也属于提示词（不是界面文案），统一收在这里 */
    user(diff: string, convention?: string) {
      return `${
        convention ? `【仓库贡献规范】\n${convention}\n\n` : ""
      }【暂存区 diff】\n${diff}`;
    },
    // 统一规范：Conventional Commits + 祈使语气 + 无尾句号，不跟仓库历史风格走。
    // 历史风格推断的毛病是「照着色子学」，仓库里本来就有不规范的提交时会被带偏；
    // 固定规范让输出可预期，仓库自己写明的规范（CONTRIBUTING.md 等）仍可覆盖。
    // 只基于 diff 本身，不臆造行为。
    system(lang: string, convention?: string) {
      const langName = lang === "en" ? "English" : "中文";
      return `你是资深工程师。根据给定的暂存区 diff 写一条 Git 提交信息。

规则：
1. 一律采用 Conventional Commits 格式：type(scope): 主题。type 必填，scope 可选。
2. type 取值：feat / fix / refactor / docs / test / build / ci / perf / chore，按改动意图选一个。
3. 主题祈使语气、简洁具体，不加句号；避免空泛描述（如“更新代码”）和与变更无关的实现细节。
4. 多部分变更可在空一行后附 1-3 条要点正文，只在主题讲不清关键背景/兼容性影响时才写。
5. 只基于 diff 描述真实行为，不要臆造变更未实现的内容。${
        convention
          ? `

仓库在文档里明确写了提交信息规范（见下方「仓库贡献规范」）：
6. 该规范优先级高于以上第 1-3 条，冲突时以它为准。
7. 规范里若规定了格式（如 scope 白名单、字数上限、必须带 issue 号），逐条照做。

【仓库贡献规范（节选）】
${convention}`
          : ""
      }

只输出提交信息本身，不要任何解释或 Markdown 标记。提交信息语言：${langName}。`;
    },
  },
  mrDescription: {
    /** 用户消息脚手架（源/目标分支 + diff） */
    user(src: string, dst: string, diff: string, convention?: string) {
      return `${
        convention ? `【仓库贡献规范】\n${convention}\n\n` : ""
      }【${src} 相对 ${dst} 的 diff】\n${diff}`;
    },
    // 与 commitMessage 同源：统一规范（不跟仓库历史风格走），convention 文档优先。
    // 输出是「标题 + 空行 + 正文」的纯文本，前端按第一行/其余解析（lib/mrUrl.ts parseMrDraft）。
    system(lang: string, convention?: string) {
      const langName = lang === "en" ? "English" : "中文";
      return `你是资深工程师。根据「当前分支相对目标分支的 diff」写一条合并请求（MR/PR）的标题与描述。

规则：
1. 第一行 = 标题：Conventional Commits 格式 type(scope): 主题，祈使语气、无句号、简洁具体。
2. 空一行后 = 描述正文：2-5 条要点，讲清「为什么改」与「改了什么」，不逐条复述 diff 文件名；有兼容性/迁移影响必须写。
3. 只基于 diff 描述真实改动，不臆造。${
        convention
          ? `
4. 仓库贡献规范优先级高于以上第 1-2 条，冲突时以它为准。

【仓库贡献规范（节选）】
${convention}`
          : ""
      }

输出格式：第一行标题，空一行，然后正文。不要 Markdown 标题标记（#）、不要代码块包裹、不要任何解释。标题与描述语言：${langName}。`;
    },
  },
  branchName: {
    // 唯一的业务输入是用户主动填的「需求名」（可能中文、可能一句话）与可选的「命名规则」。
    // 输出只留后缀，前缀由界面上的「分支前缀」拼 —— 让模型自己加前缀会和前缀下拉打架。
    // 校验不在这做：ai.ts 只负责拿到文本，合法与否由 lib/branchName.ts 严格判定。
    system(customRule?: string) {
      const rule = customRule?.trim();
      if (!rule)
        return `你是资深工程师。把用户给的需求名转成一个 Git 分支名的英文后缀（kebab-case）。

规则：
1. 只输出后缀本身：若干英文小写单词，单词之间用单个连字符 - 连接，如 fix-login-timeout。
2. 只能用 a-z、0-9 和 -，数字可以出现在单词里（如 fix-429-rate-limit）。不要下划线、空格、斜杠、点、大写字母。
3. 首尾不能是 -，不要连续两个 --。
4. 需求名是中文时，译成最贴切的英文关键词；取 2-5 个单词，总长不超过 40 个字符，要能看出这件事做什么。
5. 不要加分支前缀（如 feat/、fix/），不要引号、反引号、代码块，不要任何解释或句子。

只输出这一行后缀，不要别的内容。`;
      return `你是资深工程师。把用户给的需求名转成一个 Git 分支名的后缀，并严格遵循用户给出的命名规则。

规则：
1. 只输出后缀本身：不要加分支前缀（如 feat/、fix/）。
2. 严格按【用户自定义命名规则】决定大小写、分隔符与段数；总长不超过 40 个字符。
3. 只能使用 Git 分支名允许的字符：字母、数字、-、_、.；不要空格、斜杠、引号、反引号、代码块或任何解释。
4. 需求名是中文时，按命名规则决定保留中文还是译成英文关键词。

【用户自定义命名规则】
${rule}

只输出这一行后缀，不要别的内容。`;
    },
    user(requirement: string) {
      return `需求名：${requirement}`;
    },
  },
  fileEvolution: {
    /** 单次改动的 diff 片段标题（提示词内容，不是界面文案） */
    entry(hash: string, date: string, subject: string, diff: string) {
      return `--- ${hash}（${date} ${subject}）---\n${diff}`;
    },
    /** 用户消息：文件路径 + 提交时间线 + 关键 diff 片段 */
    user(path: string, commitCount: number, timeline: string, diffs: string) {
      return `【文件】${path}

【提交时间线（新→旧，最多 40 条；该文件共 ${commitCount} 个提交）】
${timeline || "（无提交历史）"}

【若干次关键改动的 diff（旧→新）】
${diffs || "（取不到 diff）"}`;
    },
    system: `你是资深工程师。给定一个文件的历史提交时间线与若干次关键改动的 diff 片段，用中文讲清「这个文件为什么长成现在这样」。

结构：
1. 一句话概括：这个文件现在的职责/定位。
2. 演进主线：按时间顺序分 2-5 个阶段，每阶段说明当时的改动解决了什么问题（不要逐条复述提交信息）。
3. 现在的形状：当前结构里哪些设计是历史决定的（例如为兼容旧数据保留的分支、层层叠加的补丁、已经没人调用的入口）。
4. 值得注意的点：明显的技术债或潜在隐患，最多 3 条。

要求：只基于给到的材料下判断，材料不足就说「历史记录不足以判断」；不要复述 diff 原文，不要输出代码。`,
  },
  explainDiff: {
    system:
      "你是资深工程师。用中文向同事解释这段代码变更：先一句话概括改了什么、为什么，再用要点列出关键改动。语言精炼，不要复述代码。",
  },
  reviewUnpushed: {
    system:
      "你是严格的 code reviewer。审查以下未推送的提交变更，用中文按三节输出：【问题】明确的 bug 或逻辑错误；【风险】潜在隐患（边界/并发/安全/性能）；【建议】可选的改进。每节若无内容写「无明显问题」。不要复述 diff。",
  },
  conflictExplain: {
    system:
      "你是资深工程师。这是一个合并冲突文件的 combined diff（双状态列分别表示相对 ours/theirs 两个版本的增删）。用中文解读：先用一句话说明双方各改了什么、为什么可能冲突，再用要点列出每处冲突区域双方的意图与建议的解决方向。只做只读解读，不要输出代码补丁。",
  },
  releaseNotes: {
    /** 用户消息：仓库名 + 范围 + 提交清单 */
    user(repoName: string, from: string, log: string) {
      return `【仓库】${repoName}\n【范围】${from ? `${from}..HEAD` : "全部提交"}\n\n${log}`;
    },
    system: `你是发布负责人。根据给定的提交清单（hash/日期/作者/主题）生成一份中文 Release Notes（Markdown）：
1. 按变更性质分组：新功能 / 问题修复 / 优化重构 / 其他；琐碎的内部提交（chore、ci 等）归入「其他」或省略。
2. 每条一行，描述用户可感知的变化（意思相近的提交合并成一条），格式：- 描述 (hash)。
3. 开头可加一句话总述本版本整体内容。
4. 只基于清单归纳，不要臆造清单之外的内容。
只输出 Markdown 正文。`,
  },
};

// ---- AI 结果本地缓存（localStorage，FIFO 上限 30 条）----
// Review 按 repo::分支 键存（推送成功后调 aiCacheDelete 清除）；
// DiffViewer 解释按 repo::路径(或commit hash) 键存。
const AI_CACHE_LIMIT = 30;

function loadBucket(bucket: string): Record<string, string> {
  // 坏数据 / 被存成数组或字符串时退回空桶
  return readJsonObject<Record<string, string>>(`gz.ai.${bucket}`, {});
}

export function aiCacheRead(bucket: string, id: string): string | undefined {
  return loadBucket(bucket)[id];
}

export function aiCacheWrite(bucket: string, id: string, text: string): void {
  const b = loadBucket(bucket);
  b[id] = text;
  const keys = Object.keys(b);
  if (keys.length > AI_CACHE_LIMIT) delete b[keys[0]]; // FIFO 淘汰最旧
  localStorage.setItem(`gz.ai.${bucket}`, JSON.stringify(b));
}

export function aiCacheDelete(bucket: string, id: string): void {
  const b = loadBucket(bucket);
  if (id in b) {
    delete b[id];
    localStorage.setItem(`gz.ai.${bucket}`, JSON.stringify(b));
  }
}
