import type { FieldSpec } from './cliSettings';

/*
 * The value logic of the plugin pages' field kinds (`secret`, `model`,
 * `limit`, `rules`), ported from the desktop's
 * `components/cli/SettingsFields.tsx` so the controls stay thin and Jest can
 * check the rules.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// --- bounded integer -------------------------------------------------------

/** The whole number in `text` when it lies within `range` (the desktop's `SshConnectionSettings.parseBoundedInteger`). */
export function parseBoundedInteger(text: string, range: { min: number; max: number }): number | undefined {
  if (!/^\s*\d+\s*$/.test(text)) return undefined;
  const value = Number(text);
  return value >= range.min && value <= range.max ? value : undefined;
}

// --- secret -----------------------------------------------------------------

/** How a `secret` field shows its value: the stored placeholder is never shown back. */
export function secretView(value: unknown, placeholder: string): { stored: boolean; reference: boolean; text: string } {
  const stored = value === placeholder;
  // `$ENV` and `!command` references name where the secret lives; they are shown.
  const reference = typeof value === 'string' && (value.startsWith('$') || value.startsWith('!'));
  return { stored, reference, text: typeof value === 'string' && !stored ? value : '' };
}

/**
 * The value after typing `next`. `stored`: the field held the placeholder when
 * the page loaded and was not cleared since, so emptying the input goes back
 * to the stored value instead of removing it (the desktop's intent; it reads
 * `stored` from the current value, which typing has already replaced).
 */
export function secretChange(next: string, stored: boolean, placeholder: string): string | undefined {
  if (next) return next;
  return stored ? placeholder : undefined;
}

// --- model ------------------------------------------------------------------

/** `provider/model-id` of a string or `{ provider, modelId }` value. */
export function modelKey(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (isRecord(value) && typeof value.provider === 'string' && typeof value.modelId === 'string') return `${value.provider}/${value.modelId}`;
  return undefined;
}

/** What a model field offers: its extra options, the enabled models, and the current value when neither has it. */
export function modelChoices(field: Extract<FieldSpec, { kind: 'model' }>, models: readonly string[], value: unknown): string[] {
  const extra = field.extra ?? [];
  const choices = [...extra, ...models.filter((model) => !extra.includes(model))];
  const current = modelKey(value);
  if (current && !choices.includes(current)) choices.push(current);
  return choices;
}

/** The stored value for a picked choice, in the field's format. */
export function modelValue(field: Extract<FieldSpec, { kind: 'model' }>, choice: string): unknown {
  if (field.format === 'string' || (field.extra ?? []).includes(choice)) return choice;
  const slash = choice.indexOf('/');
  return { provider: choice.slice(0, slash), modelId: choice.slice(slash + 1) };
}

// --- limit ------------------------------------------------------------------

export type LimitMode = 'default' | 'null' | 'custom';

export function limitMode(value: unknown): LimitMode {
  return value === undefined ? 'default' : value === null ? 'null' : 'custom';
}

/** The value a mode switch writes: unset, `null`, or the default as a starting number. */
export function limitValue(field: Extract<FieldSpec, { kind: 'limit' }>, mode: LimitMode): number | null | undefined {
  return mode === 'null' ? null : mode === 'custom' ? field.default : undefined;
}

// --- rules ------------------------------------------------------------------

export type RuleRow = { key: number; pattern: string; action: unknown };

let nextRuleKey = 0;
export const newRuleKey = () => nextRuleKey++;

/** A rule map as rows in its order; a plain action applies to everything, like a lone `*` pattern. */
export function ruleRows(value: unknown): RuleRow[] {
  if (typeof value === 'string') return [{ key: newRuleKey(), pattern: '*', action: value }];
  if (!isRecord(value)) return [];
  return Object.entries(value).map(([pattern, action]) => ({ key: newRuleKey(), pattern, action }));
}

/** Rows back into a map; blank patterns are dropped, and for a repeated pattern the later row wins. */
export function rulesValue(rows: readonly RuleRow[]): Record<string, unknown> | undefined {
  const kept = rows.filter((row) => row.pattern.trim() !== '');
  return kept.length > 0 ? Object.fromEntries(kept.map((row) => [row.pattern.trim(), row.action])) : undefined;
}

/** Whether `rows` already stand for `value`, so an outside change (a reload) is told apart from typing. */
export function rulesMatch(rows: readonly RuleRow[], value: unknown): boolean {
  return JSON.stringify(rulesValue(rows)) === JSON.stringify(typeof value === 'string' ? { '*': value } : value);
}

/** Patterns used by more than one row (trimmed); only the later one applies. */
export function duplicatePatterns(rows: readonly RuleRow[]): Set<string> {
  const seen = new Map<string, number>();
  for (const row of rows) {
    const pattern = row.pattern.trim();
    if (pattern) seen.set(pattern, (seen.get(pattern) ?? 0) + 1);
  }
  return new Set([...seen].filter(([, count]) => count > 1).map(([pattern]) => pattern));
}

/** `rows` with the row at `index` moved by `by` places; out of range leaves them as they are. */
export function moveRule(rows: readonly RuleRow[], index: number, by: number): RuleRow[] {
  const target = index + by;
  if (index < 0 || index >= rows.length || target < 0 || target >= rows.length) return [...rows];
  const next = [...rows];
  const [row] = next.splice(index, 1);
  if (row) next.splice(target, 0, row);
  return next;
}

export function ruleAction(action: unknown): string {
  if (typeof action === 'string') return action;
  return isRecord(action) && typeof action.action === 'string' ? action.action : '';
}

export function ruleReason(action: unknown): string | undefined {
  return isRecord(action) && typeof action.reason === 'string' ? action.reason : undefined;
}

/** A rule's action switched to `action`; a reason is kept only for `reasonAction` (or any action when unset). */
export function withRuleAction(field: Extract<FieldSpec, { kind: 'rules' }>, current: unknown, action: string): unknown {
  const keepsReason = isRecord(current) && (field.reasonAction === undefined || action === field.reasonAction);
  return keepsReason ? { ...current, action } : action;
}
