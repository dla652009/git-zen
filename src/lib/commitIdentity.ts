// 提交身份预设：数据模型、校验与比对（纯函数，无 Vue 依赖，便于 node 自检）。
//
// 预设只保存在本机 localStorage；真正写进仓库的仍然只有 git config 的
// user.name / user.email（仓库级，不动全局、SSH 与凭据）。
// active 记录「这个仓库上一次是从哪个预设写入的」，删除预设时只解除关联，
// 不会反过来改仓库里已经写好的身份。
import { t } from "../i18n/index.ts";

export interface IdentityValue {
  name: string;
  email: string;
}

export interface IdentityPreset extends IdentityValue {
  id: string;
  /** 预设名称，用来在列表里辨认（如「工作」「个人」） */
  label: string;
}

export interface IdentityStore {
  presets: IdentityPreset[];
  /** 仓库路径 → 预设 id；仓库改用普通路径键，与 gz.remoteLinks 口径一致 */
  active: Record<string, string>;
}

export interface IdentityFieldErrors {
  label?: string;
  name?: string;
  email?: string;
}

export const IDENTITY_STORE_KEY = "gz.commitIdentity";

/** 无原型对象：仓库键来自用户可改的 localStorage，避免命中 Object.prototype */
function emptyActive(): Record<string, string> {
  return Object.create(null) as Record<string, string>;
}

export function emptyIdentityStore(): IdentityStore {
  return { presets: [], active: emptyActive() };
}

function clean(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/** 放宽到「不含空白的单 @」：本地部分与域名部分都非空即可 */
export function isValidEmail(email: string): boolean {
  const s = email.trim();
  if (!s || /\s/.test(s)) return false;
  const parts = s.split("@");
  return parts.length === 2 && parts[0] !== "" && parts[1] !== "";
}

export interface PresetDraft {
  label: string;
  name: string;
  email: string;
}

export function validatePresetDraft(d: PresetDraft): IdentityFieldErrors {
  const errors: IdentityFieldErrors = {};
  if (!d.label.trim()) errors.label = t("identity.err.label");
  if (!d.name.trim()) errors.name = t("identity.err.name");
  if (!d.email.trim()) errors.email = t("identity.err.email");
  else if (!isValidEmail(d.email)) errors.email = t("identity.err.emailFormat");
  return errors;
}

export function hasErrors(errors: IdentityFieldErrors): boolean {
  return !!(errors.label || errors.name || errors.email);
}

/**
 * 仓库身份的校验：两者都空表示「这次不写入」，合法；
 * 只要填了任意一项，就必须两项齐全且邮箱合法。
 */
export function validateIdentity(d: IdentityValue): IdentityFieldErrors {
  if (!d.name.trim() && !d.email.trim()) return {};
  const { label: _label, ...errors } = validatePresetDraft({ label: "x", ...d });
  return errors;
}

/**
 * 解析已存数据。坏数据逐项丢弃，不做「宽容纠错」：
 * 预设缺名称/名称/合法邮箱就不收，重复 id 只留第一条，指向不存在预设的关联也删掉。
 */
export function parseIdentityStore(raw: unknown): IdentityStore {
  const out = emptyIdentityStore();
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return out;
  const root = raw as Record<string, unknown>;

  const seen = new Set<string>();
  for (const item of Array.isArray(root.presets) ? root.presets : []) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
    const p = item as Record<string, unknown>;
    const id = clean(p.id);
    const label = clean(p.label);
    const name = clean(p.name);
    const email = clean(p.email);
    if (!id || seen.has(id) || !label || !name || !isValidEmail(email)) continue;
    seen.add(id);
    out.presets.push({ id, label, name, email });
  }

  const active = root.active;
  if (active !== null && typeof active === "object" && !Array.isArray(active)) {
    for (const [repo, pid] of Object.entries(active as Record<string, unknown>)) {
      const key = repo.trim();
      const id = clean(pid);
      if (key && id && seen.has(id)) out.active[key] = id;
    }
  }
  return out;
}

/** JSON 文本 → store；解析失败、空串、形状不对都退回空存储 */
export function loadIdentityStore(raw: string | null): IdentityStore {
  if (!raw) return emptyIdentityStore();
  try {
    return parseIdentityStore(JSON.parse(raw) as unknown);
  } catch {
    return emptyIdentityStore();
  }
}

export function newPresetId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function addPreset(
  store: IdentityStore,
  draft: PresetDraft,
  id: string = newPresetId(),
): IdentityStore {
  return {
    ...store,
    presets: [
      ...store.presets,
      { id, label: draft.label.trim(), name: draft.name.trim(), email: draft.email.trim() },
    ],
  };
}

export function updatePreset(store: IdentityStore, id: string, draft: PresetDraft): IdentityStore {
  return {
    ...store,
    presets: store.presets.map((p) =>
      p.id === id
        ? { ...p, label: draft.label.trim(), name: draft.name.trim(), email: draft.email.trim() }
        : p,
    ),
  };
}

export interface RemovePresetResult {
  store: IdentityStore;
  /** 被解除关联的仓库路径（用于提示用户：仓库里的身份没有被改动） */
  unlinked: string[];
}

/** 删除预设并把所有指向它的仓库关联一并解除；不会修改任何 git config */
export function removePreset(store: IdentityStore, id: string): RemovePresetResult {
  const active = emptyActive();
  const unlinked: string[] = [];
  for (const [repo, pid] of Object.entries(store.active)) {
    if (pid === id) unlinked.push(repo);
    else active[repo] = pid;
  }
  return {
    store: { presets: store.presets.filter((p) => p.id !== id), active },
    unlinked,
  };
}

/** 记录/清除某仓库当前的预设关联。presetId 为空表示「自定义」 */
export function setActivePreset(
  store: IdentityStore,
  repo: string,
  presetId: string | null,
): IdentityStore {
  const active = emptyActive();
  for (const [r, pid] of Object.entries(store.active)) active[r] = pid;
  const key = repo.trim();
  if (key) {
    if (presetId) active[key] = presetId;
    else delete active[key];
  }
  return { ...store, active };
}

export function activePresetOf(store: IdentityStore, repo: string): IdentityPreset | null {
  const id = store.active[repo];
  return store.presets.find((p) => p.id === id) ?? null;
}

export type IdentitySource = "none" | "preset" | "manual";

export interface IdentityComparison {
  source: IdentitySource;
  matchesPreset: boolean;
  presetLabel: string | null;
  name: string;
  email: string;
}

/**
 * 实际生效身份与预设的比对结论。
 * source=none：两项都没配；preset：与关联预设逐字一致；manual：实际值来自别处
 * （仓库自定义、全局配置或环境覆盖），UI 应如实展示并标出「不来自预设」。
 */
export function compareIdentity(
  actual: IdentityValue,
  preset: IdentityPreset | null,
): IdentityComparison {
  const name = actual.name.trim();
  const email = actual.email.trim();
  const matchesPreset =
    !!preset && name === preset.name.trim() && email === preset.email.trim();
  const source: IdentitySource =
    !name && !email ? "none" : matchesPreset ? "preset" : "manual";
  return { source, matchesPreset, presetLabel: preset?.label ?? null, name, email };
}

// ---- localStorage 读写（只在浏览器里调用；自检脚本不触达）----

export function readIdentityStore(): IdentityStore {
  try {
    if (typeof localStorage === "undefined") return emptyIdentityStore();
    return loadIdentityStore(localStorage.getItem(IDENTITY_STORE_KEY));
  } catch {
    return emptyIdentityStore();
  }
}

export function writeIdentityStore(store: IdentityStore): void {
  try {
    localStorage.setItem(IDENTITY_STORE_KEY, JSON.stringify(store));
  } catch {
    // 存储不可用（隐私模式/配额满）时只影响本机预设，不影响仓库级 git config
  }
}
