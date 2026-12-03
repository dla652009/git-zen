// 命名空间：AI 面板与通用 AI 错误
import type { Message } from "../types";

export const aiZh = {} satisfies Record<string, Message>;
export const aiEn: Record<keyof typeof aiZh, Message> = {};
