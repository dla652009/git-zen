// i18n 基础类型。文案值可以是普通字符串，或英文单复数两档。
export type Message = string | { one: string; other: string };

/** 插值参数；count 同时用于选择单复数（1 → one，其余 → other）。 */
export type MessageParams = Record<string, string | number>;
