// 轻量 i18n：不引第三方库。
//
// - 语言状态在 locale ref 里，由 settings 的 applySettings() 同步过来；
//   模板/计算属性里调用 t() 会读取 locale，因此切换语言无需重启即可重渲染。
// - t() 支持 {name} 插值与 count 单复数（英文 1 commit / 2 commits）。
// - 当前语言缺键时回退中文；两边都没有才返回键名（正常构建不会走到，类型已兜住）。
import { ref } from "vue";
import { zh, type MessageKey, type Message } from "./zh.ts";
import { en } from "./en.ts";
import type { MessageParams } from "./types.ts";

export type { MessageKey, Message };

export type Locale = "zh" | "en";

/** 当前语言。settings.language 是持久化来源，这里只是渲染用的镜像。 */
export const locale = ref<Locale>("zh");

export function setLocale(next: Locale | string | undefined): void {
  locale.value = next === "en" ? "en" : "zh";
}

export function getLocale(): Locale {
  return locale.value;
}

type Dict = Record<string, Message>;

const DICTS: Record<Locale, Dict> = { zh, en };

/**
 * 按语言取文案；当前语言缺失或为空串时回退中文。
 * 单独导出便于单测直接验证回退路径（不依赖真实字典也缺键）。
 */
export function resolveMessage(
  lang: Locale,
  key: string,
  dicts: Record<string, Dict> = DICTS,
): Message | undefined {
  const hit = dicts[lang]?.[key];
  if (hit !== undefined && hit !== "") return hit;
  const fallback = dicts.zh?.[key];
  return fallback !== undefined && fallback !== "" ? fallback : undefined;
}

function pickPlural(msg: { one: string; other: string }, params?: MessageParams): string {
  const n = Number(params?.count ?? 0);
  return n === 1 ? msg.one : msg.other;
}

/** 单复数选择 + {name} 插值。缺失的参数保留原占位符，便于发现漏传。 */
export function formatMessage(msg: Message, params?: MessageParams): string {
  const text = typeof msg === "string" ? msg : pickPlural(msg, params);
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (all, key: string) =>
    key in params ? String(params[key]) : all,
  );
}

export function t(key: MessageKey, params?: MessageParams): string {
  const msg = resolveMessage(locale.value, key);
  return msg === undefined ? key : formatMessage(msg, params);
}
