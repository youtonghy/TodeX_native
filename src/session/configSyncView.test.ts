import { configSyncHash, planConfigSync, type ConfigSyncItem, type ConfigSyncSnapshot } from '@todex/protocol/configSync';
import { REDACTED, configSyncItemText, configSyncRows, redactConfigValue } from './configSyncView';

function item(key: string, payload: unknown, kind: ConfigSyncItem['kind'] = 'mcpServer'): ConfigSyncItem {
  return { key, category: 'mcp', kind, group: 'codex', label: key, hash: configSyncHash(payload), payload, warnings: [] };
}

const snapshot = (items: ConfigSyncItem[]): ConfigSyncSnapshot => ({ categories: ['mcp'], items, errors: [] });

test('rows list the plan in source order, then what only the target has', () => {
  const source = snapshot([item('mcp:codex:a', { config: 1 }), item('mcp:codex:b', { config: 2 })]);
  const target = snapshot([item('mcp:codex:b', { config: 3 }), item('mcp:codex:z', { config: 9 })]);
  const rows = configSyncRows(planConfigSync(source, target), target);
  expect(rows.map((row) => [row.key, row.status, Boolean(row.entry), Boolean(row.target)])).toEqual([
    ['mcp:codex:a', 'new', true, false],
    ['mcp:codex:b', 'update', true, true],
    ['mcp:codex:z', 'targetOnly', false, true],
  ]);
});

test('secrets are hidden by key name, in env and header maps, and by shape', () => {
  expect(redactConfigValue({
    command: 'npx',
    apiKey: 'abc',
    env: { HOME_DIR: '/home/me', PORT: 8080 },
    headers: { 'X-Plain': 'value' },
    note: 'sk-live-123',
    nested: [{ authToken: 'x' }],
    empty: { password: '' },
  })).toEqual({
    command: 'npx',
    apiKey: REDACTED,
    env: { HOME_DIR: REDACTED, PORT: REDACTED },
    headers: { 'X-Plain': REDACTED },
    note: REDACTED,
    nested: [{ authToken: REDACTED }],
    // An empty secret stays empty: it shows that nothing is set.
    empty: { password: '' },
  });
});

test('item text shows MCP config redacted and skills as file sizes only', () => {
  expect(configSyncItemText(item('mcp:codex:a', { config: { url: 'https://x', headers: { Authorization: 'Bearer t' } } }))).toBe(
    JSON.stringify({ url: 'https://x', headers: { Authorization: REDACTED } }, null, 2),
  );
  const skill = item('skills:shared:s', { files: [{ path: 'SKILL.md', contentBase64: 'aGVsbG8=' }] }, 'skill');
  expect(configSyncItemText(skill)).toBe('SKILL.md  (5 B)');
});
