import { PI_SECRET_PLACEHOLDER } from '@todex/protocol/v2';
import type { FieldSpec } from './cliSettings';
import {
  duplicatePatterns,
  limitMode,
  limitValue,
  modelChoices,
  modelValue,
  moveRule,
  ruleRows,
  rulesMatch,
  rulesValue,
  secretChange,
  secretView,
  withRuleAction,
} from './settingsFields';

const rules: Extract<FieldSpec, { kind: 'rules' }> = { kind: 'rules', path: ['permission', 'bash'], actions: ['allow', 'ask', 'deny'], reasonAction: 'deny' };

test('rules keep their order through rows, and moving a row reorders the saved map', () => {
  const value = { '*': 'ask', 'git status': 'allow', 'git push *': { action: 'deny', reason: 'review first' } };
  const rows = ruleRows(value);
  expect(rows.map((row) => row.pattern)).toEqual(['*', 'git status', 'git push *']);
  expect(rulesMatch(rows, value)).toBe(true);
  const moved = moveRule(rows, 2, -1);
  expect(Object.keys(rulesValue(moved) ?? {})).toEqual(['*', 'git push *', 'git status']);
  // Out of range moves change nothing.
  expect(moveRule(rows, 0, -1).map((row) => row.pattern)).toEqual(['*', 'git status', 'git push *']);
  // A plain action is one `*` rule.
  expect(ruleRows('deny').map((row) => [row.pattern, row.action])).toEqual([['*', 'deny']]);
  expect(rulesMatch(ruleRows('deny'), 'deny')).toBe(true);
});

test('duplicate patterns are flagged; the later one wins and blank patterns are dropped', () => {
  const rows = [
    { key: 1, pattern: 'rm *', action: 'deny' },
    { key: 2, pattern: ' ', action: 'ask' },
    { key: 3, pattern: 'rm * ', action: 'allow' },
  ];
  expect([...duplicatePatterns(rows)]).toEqual(['rm *']);
  expect(rulesValue(rows)).toEqual({ 'rm *': 'allow' });
  expect(rulesValue([{ key: 4, pattern: '', action: 'ask' }])).toBeUndefined();
});

test('a reason stays only with the reason action', () => {
  const denied = { action: 'deny', reason: 'no' };
  expect(withRuleAction(rules, denied, 'ask')).toBe('ask');
  expect(withRuleAction(rules, denied, 'deny')).toEqual(denied);
  expect(withRuleAction(rules, 'allow', 'deny')).toBe('deny');
  expect(withRuleAction({ ...rules, reasonAction: undefined }, denied, 'ask')).toEqual({ action: 'ask', reason: 'no' });
});

test('a stored secret is never shown and is written back unchanged unless replaced or cleared', () => {
  expect(secretView(PI_SECRET_PLACEHOLDER, PI_SECRET_PLACEHOLDER)).toEqual({ stored: true, reference: false, text: '' });
  expect(secretView('$EXA_KEY', PI_SECRET_PLACEHOLDER)).toEqual({ stored: false, reference: true, text: '$EXA_KEY' });
  expect(secretChange('sk-new', true, PI_SECRET_PLACEHOLDER)).toBe('sk-new');
  // Emptying a replacement goes back to the stored value; with nothing stored it removes the key.
  expect(secretChange('', true, PI_SECRET_PLACEHOLDER)).toBe(PI_SECRET_PLACEHOLDER);
  expect(secretChange('', false, PI_SECRET_PLACEHOLDER)).toBeUndefined();
});

test('model fields offer extras, enabled models and the current value, in the field format', () => {
  const field: Extract<FieldSpec, { kind: 'model' }> = { kind: 'model', path: ['m'], format: 'object', extra: ['default'] };
  expect(modelChoices(field, ['a/x', 'b/y'], { provider: 'c', modelId: 'z/1' })).toEqual(['default', 'a/x', 'b/y', 'c/z/1']);
  expect(modelValue(field, 'c/z/1')).toEqual({ provider: 'c', modelId: 'z/1' });
  expect(modelValue(field, 'default')).toBe('default');
  expect(modelValue({ ...field, format: 'string' }, 'a/x')).toBe('a/x');
});

test('a limit is unset, null or a number', () => {
  const field: Extract<FieldSpec, { kind: 'limit' }> = { kind: 'limit', path: ['n'], min: 1, max: 10, default: 3 };
  expect([limitMode(undefined), limitMode(null), limitMode(5)]).toEqual(['default', 'null', 'custom']);
  expect([limitValue(field, 'default'), limitValue(field, 'null'), limitValue(field, 'custom')]).toEqual([undefined, null, 3]);
});
