import { ConnectionError, ConnectionErrorType } from '@todex/protocol/connectionError';
import type { CliSettingsDocument } from '@todex/protocol/v2';
import { rawError, rawObjectError, saveRawCliSettings } from './cliRawSettings';

const doc = (patch: Partial<CliSettingsDocument> = {}): CliSettingsDocument => ({
  path: '/home/.claude/settings.json', format: 'json', exists: true, revision: 'r1', text: '{}', settings: {}, ...patch,
});

test('JSON must be an object; TOML and YAML are left to the backend', () => {
  expect(rawObjectError('{"a":1}')).toBeNull();
  expect(rawObjectError('[]')).toBe('settings.json must contain a JSON object');
  expect(rawObjectError('{')).toEqual(expect.any(String));
  expect(rawError(doc(), 'nope')).toEqual(expect.any(String));
  expect(rawError(doc({ format: 'toml' }), 'not = [toml')).toBeNull();
  expect(rawError(doc({ format: 'yaml' }), ':')).toBeNull();
});

test('the whole file goes with its revision; a stale one reads the latest document', async () => {
  const saved = doc({ revision: 'r2', text: '{"a":1}' });
  const api = {
    replaceCliSettings: jest.fn(async () => saved),
    getCliSettings: jest.fn(async () => doc({ revision: 'r3', text: '{"b":2}' })),
  };
  await expect(saveRawCliSettings(api, 'claude-code', doc(), '{"a":1}')).resolves.toEqual({ kind: 'saved', doc: saved });
  expect(api.replaceCliSettings).toHaveBeenCalledWith('claude-code', 'r1', '{"a":1}');

  const conflict = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'stale', 'HTTP 409');
  conflict.httpStatus = 409;
  api.replaceCliSettings = jest.fn(async () => { throw conflict; });
  await expect(saveRawCliSettings(api, 'claude-code', doc(), '{"a":1}')).resolves.toEqual({ kind: 'conflict', doc: doc({ revision: 'r3', text: '{"b":2}' }) });

  api.replaceCliSettings = jest.fn(async () => { throw new Error('invalid TOML'); });
  await expect(saveRawCliSettings(api, 'codex', doc({ format: 'toml' }), 'x')).rejects.toThrow('invalid TOML');
});
