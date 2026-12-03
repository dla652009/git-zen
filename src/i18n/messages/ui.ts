// 命名空间：ui 基础组件
import type { Message } from "../types";

export const uiZh = {
  "ui.select.placeholder": "请选择",
  "ui.toast.moreEarlier": "另有 {count} 条更早的提示",
} satisfies Record<string, Message>;

export const uiEn: Record<keyof typeof uiZh, Message> = {
  "ui.select.placeholder": "Select…",
  "ui.toast.moreEarlier": {
    one: "{count} earlier notice",
    other: "{count} earlier notices",
  },
};
