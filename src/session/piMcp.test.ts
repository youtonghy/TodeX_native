import { ConnectionError, ConnectionErrorType } from '@todex/protocol/connectionError';
import type { PiMcpDocument, PiPluginList } from '@todex/protocol/v2';
import type { SettingsNotice } from './cliSettings';
import {
  PiMcp,
  parseKeyValues,
  parsePiMcpEntry,
  piMcpEntry,
  piMcpForm,
  piMcpFormError,
  piMcpServerPatch,
  piMcpTarget,
  piMcpToggled,
  type PiMcpApi,
} from './piMcp';

function conflict(): ConnectionError {
  const error = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'stale', 'HTTP 409');
  error.httpStatus = 409;
  return error;
}

test('the server form follows Pi\'s rules', () => {
  const form = piMcpForm('docs', { command: 'npx', args: ['-y', 'docs-mcp'], env: { TOKEN: '${TOKEN}' } });
  expect(piMcpFormError(form, ['other'])).toBeNull();
  expect(piMcpFormError({ ...form, name: 'bad name' }, [])).toBe('name');
  // `-` and `_` count as the same name.
  expect(piMcpFormError({ ...form, name: 'my-docs' }, ['my_docs'])).toBe('nameTaken');
  expect(piMcpFormError({ ...form, command: ' ' }, [])).toBe('command');
  expect(piMcpFormError({ ...form, env: 'NOEQUALS' }, [])).toBe('env');
  expect(piMcpFormError({ ...form, transport: 'http', url: 'ftp://x' }, [])).toBe('url');
  expect(piMcpFormError({ ...form, transport: 'http', url: 'https://x/mcp', headers: '=v' }, [])).toBe('headers');
  expect(piMcpFormError({ ...form, timeout: '0' }, [])).toBe('timeout');
  expect(parseKeyValues('A=1\n\nB=x=y')).toEqual({ A: '1', B: 'x=y' });
});

test('the entry keeps keys the form does not edit and drops the other transport\'s', () => {
  const base = { command: 'npx', args: ['a'], env: { K: 'v' }, toolExposure: { search: 'direct' as const }, enabled: false, exposure: 'codemode-deferred' as const };
  const form = piMcpForm('docs', base);
  expect(form.exposure).toBe('codemode');
  const http = piMcpEntry({ ...form, transport: 'http', url: 'https://x/mcp', headers: 'Authorization=Bearer ${T}', timeout: '30' }, base);
  expect(http).toEqual({ url: 'https://x/mcp', headers: { Authorization: 'Bearer ${T}' }, toolExposure: { search: 'direct' }, enabled: false, timeout: 30 });
  expect(piMcpTarget(http)).toBe('https://x/mcp');
  expect(piMcpTarget(base)).toBe('npx a');
  expect(parsePiMcpEntry('[1]')).toBeNull();
  expect(parsePiMcpEntry('{"url":"https://x"}')).toEqual({ url: 'https://x' });
});

test('renaming removes the old entry; the switch writes only `enabled: false`', () => {
  expect(piMcpServerPatch('old', 'new', { command: 'x' })).toEqual({ new: { command: 'x' }, old: null });
  expect(piMcpServerPatch(null, 'new', { command: 'x' })).toEqual({ new: { command: 'x' } });
  expect(piMcpToggled({ command: 'x' }, false)).toEqual({ command: 'x', enabled: false });
  expect(piMcpToggled({ command: 'x', enabled: false }, true)).toEqual({ command: 'x' });
});

const mcpDoc = (revision: string, builtinEnabled = true): PiMcpDocument => ({
  path: '/h/.pi/agent/mcp.json', exists: true, revision, config: { mcpServers: {} }, builtinEnabled, adapterInstalled: false,
});

test('a stale write reloads the file and reports it; enabling the built-in reloads too', async () => {
  const getPiMcp = jest.fn<Promise<PiMcpDocument>, []>()
    .mockResolvedValueOnce(mcpDoc('r1', false))
    .mockResolvedValueOnce(mcpDoc('r2', false))
    .mockResolvedValueOnce(mcpDoc('r3', true));
  const plugins: PiPluginList = { settingsPath: '', revision: 's1', packages: [], builtins: [] };
  const api: PiMcpApi = {
    getPiMcp,
    patchPiMcp: jest.fn(async () => { throw conflict(); }),
    listPiPlugins: jest.fn(async () => plugins),
    setPiPluginState: jest.fn(async () => plugins),
  };
  const notices: SettingsNotice[] = [];
  const mcp = new PiMcp(() => api, (notice) => notices.push(notice));
  await mcp.load();
  expect(await mcp.apply({ autoEnableCodemode: false })).toBe(false);
  expect(notices).toEqual([{ status: 'warning', title: expect.any(String) }]);
  expect(mcp.state.get().doc?.revision).toBe('r2');
  expect(mcp.state.get().busy).toBe(false);

  await mcp.enableBuiltin();
  expect(api.setPiPluginState).toHaveBeenCalledWith('s1', { builtin: 'mcp' }, true);
  expect(mcp.state.get().doc?.builtinEnabled).toBe(true);
});
