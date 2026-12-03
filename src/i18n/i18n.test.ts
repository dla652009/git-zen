// i18n 自检：node --experimental-strip-types src/i18n/i18n.test.ts
//
// 守四件事：
// 1. 默认中文，切到英文后同键返回英文；
// 2. {name} 插值；
// 3. count 单复数（英文 1 item / 2 items）；
// 4. 当前语言缺键时回退中文，两边都缺才返回键名。
import assert from "node:assert";
import {
  formatMessage,
  getLocale,
  resolveMessage,
  setLocale,
  t,
  type Locale,
} from "./index.ts";
import type { MessageKey } from "./zh.ts";

function eq(label: string, got: string, want: string) {
  assert.equal(got, want, label);
}

// ---- 默认中文 ----
setLocale("zh");
eq("默认语言", getLocale(), "zh");
eq("中文基础键", t("common.cancel"), "取消");
eq("中文插值", t("common.itemCount", { count: 3 }), "3 项");

// ---- 切换英文 ----
setLocale("en");
eq("英文基础键", t("common.cancel"), "Cancel");
eq("英文单数", t("common.itemCount", { count: 1 }), "1 item");
eq("英文复数", t("common.itemCount", { count: 2 }), "2 items");
eq("英文零复数", t("common.itemCount", { count: 0 }), "0 items");

// ---- 语言值回退：脏值按中文处理 ----
setLocale("fr");
eq("未知语言回退中文", getLocale(), "zh");

// ---- 缺失参数保留占位符，便于发现漏传 ----
eq(
  "缺参数保留占位符",
  formatMessage("Hello {name}", {}),
  "Hello {name}",
);
eq("多余参数不影响", formatMessage("Hi {name}", { name: "A", other: 1 }), "Hi A");

// ---- 缺键回退：英文缺、中文有 → 返回中文 ----
const custom = {
  zh: { "test.onlyZh": "只有中文" },
  en: {},
} as unknown as Record<string, Record<string, string>>;
const fallback = resolveMessage("en" as Locale, "test.onlyZh", custom);
assert.equal(fallback, "只有中文", "英文缺键应回退中文");

// 空串也视为缺失（避免字典里留空导致界面空白）
const emptyEn = {
  zh: { "test.onlyZh": "只有中文" },
  en: { "test.onlyZh": "" },
} as unknown as Record<string, Record<string, string>>;
assert.equal(
  resolveMessage("en" as Locale, "test.onlyZh", emptyEn),
  "只有中文",
  "英文空串应回退中文",
);

// 两边都缺：t() 返回键名本身（正常构建被类型挡住，这里只钉兜底行为）
setLocale("en");
eq("两边都缺返回键名", t("common.__missing__" as MessageKey), "common.__missing__");

// 复原，避免影响同进程里后续加载的模块
setLocale("zh");
console.log("i18n.test.ts: all assertions passed");
