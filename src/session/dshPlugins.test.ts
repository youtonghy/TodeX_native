import { ConnectionError, ConnectionErrorType } from '@todex/protocol/connectionError';
import type { DshPluginConfigDocument, DshPluginList, DshPluginOperation, DshPluginRow, OmpPluginList, OmpPluginOperation } from '@todex/protocol/v2';
import type { SettingsNotice } from './cliSettings';
import { DshPluginConfigEditor, DshPlugins, dshPluginPatch, groupDshRows, type DshPluginConfigApi, type DshPluginsApi } from './dshPlugins';
import { OmpPlugins, type OmpPluginsApi } from './ompPlugins';

const flush = async () => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

function conflict(): ConnectionError {
  const error = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'stale', 'HTTP 409');
  error.httpStatus = 409;
  return error;
}

function manualTimers() {
  const queue: (() => void)[] = [];
  return {
    timers: { setTimeout: (callback: () => void) => queue.push(callback), clearTimeout: () => undefined },
    tick: async () => {
      queue.shift()?.();
      await flush();
    },
  };
}

const row = (id: string, source: string, sourceLayer: DshPluginRow['sourceLayer'] = 'bundle'): DshPluginRow => ({
  id, name: `@deepseek-ai/${id}`, state: { kind: 'enabled' }, source, sourceLayer, locked: false, overridden: false, toggleable: true, configurable: false,
});

test('rows are filtered and grouped by the bundle or patch file that declares them', () => {
  const rows = [row('web', '@deepseek-ai/dsh-web'), row('shell', '/home/me/.dsh/profiles/acp/patch.yml', 'profile'), row('web-api', '@deepseek-ai/dsh-web')];
  expect(groupDshRows(rows, '').map(([label, items]) => [label, items.length])).toEqual([['@deepseek-ai/dsh-web', 2], ['profiles/acp/patch.yml', 1]]);
  expect(groupDshRows(rows, 'SHELL').map(([label]) => label)).toEqual(['profiles/acp/patch.yml']);
});

const configDoc = (revision: string, config: Record<string, unknown>): DshPluginConfigDocument => ({ id: 'web', revision, config, overridden: false });

test('a settings page sends only its changed fields and replays them on a stale revision', async () => {
  expect(dshPluginPatch('web', { searchProvider: 'a', fetchProvider: 'http', other: 1 }, { searchProvider: 'b', other: 2 })).toEqual({ searchProvider: 'b', fetchProvider: null });
  const getDshPluginConfig = jest.fn<Promise<DshPluginConfigDocument>, []>()
    .mockResolvedValueOnce(configDoc('r1', { searchProvider: 'deepseek-official', fetchProvider: 'http' }))
    .mockResolvedValueOnce(configDoc('r2', { searchProvider: 'deepseek-official', fetchProvider: 'deepseek-fetch-api' }));
  const api: DshPluginConfigApi = { getDshPluginConfig, patchDshPluginConfig: jest.fn(async () => { throw conflict(); }) };
  const notices: SettingsNotice[] = [];
  const editor = new DshPluginConfigEditor('web', () => api, (notice) => notices.push(notice));
  await editor.load();
  editor.setDraft((draft) => ({ ...draft, searchProvider: 'deepseek-search-api' }));
  expect(await editor.save()).toBe(false);
  expect(api.patchDshPluginConfig).toHaveBeenCalledWith('web', 'r1', { searchProvider: 'deepseek-search-api' });
  // The field changed elsewhere keeps its new value; the edit sits on top.
  expect(editor.state.get().draft).toEqual({ searchProvider: 'deepseek-search-api', fetchProvider: 'deepseek-fetch-api' });
  expect(notices).toEqual([{ status: 'warning', title: expect.any(String) }]);
  expect(editor.dirty()).toBe(true);
});

const dshList: DshPluginList = {
  profilePath: '', revision: 'r1', manifestRevision: 'm1', pnpmAvailable: true, rows: [], packages: [], exemptions: [],
};

test('a version refusal is left to the exemption alert; other outcomes are reported', async () => {
  const clock = manualTimers();
  let current: DshPluginOperation = { id: 'op1', action: 'install', source: 'dsh-x', status: 'running', startedAt: '' };
  const api: DshPluginsApi = {
    listDshPlugins: jest.fn(async () => dshList),
    setDshPluginState: jest.fn(async () => dshList),
    setDshBundleSelected: jest.fn(async () => dshList),
    startDshPluginOperation: jest.fn(async () => current),
    getDshPluginOperation: jest.fn(async () => current),
  };
  const notices: SettingsNotice[] = [];
  const plugins = new DshPlugins(() => api, (notice) => notices.push(notice), clock.timers);
  await plugins.startOperation({ action: 'install', source: 'dsh-x' });
  current = { ...current, status: 'failed', error: 'incompatible', incompatible: [{ package: 'dsh-x', runtimeVersion: '2.0.0' }] };
  await clock.tick();
  expect(notices).toEqual([]);
  expect(plugins.operation.state.get()?.incompatible).toHaveLength(1);

  current = { id: 'op2', action: 'allow-version', source: 'dsh-x', status: 'running', startedAt: '' };
  await plugins.startOperation({ action: 'allow-version', source: 'dsh-x', runtimeVersion: '2.0.0' });
  expect(api.startDshPluginOperation).toHaveBeenLastCalledWith('allow-version', 'dsh-x', { runtimeVersion: '2.0.0', acceptRisk: true });
  current = { ...current, status: 'succeeded' };
  await clock.tick();
  expect(notices).toEqual([{ status: 'success', title: expect.stringContaining('dsh-x') }]);
});

test('omp operations are polled until they end and reload the list', async () => {
  const clock = manualTimers();
  const list: OmpPluginList = { plugins: [], marketplace: [] };
  let current: OmpPluginOperation = { id: 'op1', action: 'upgrade', spec: 'omp-x', status: 'running', startedAt: '' };
  const api: OmpPluginsApi = {
    listOmpPlugins: jest.fn(async () => list),
    setOmpPluginEnabled: jest.fn(async () => list),
    startOmpPluginOperation: jest.fn(async () => current),
    getOmpPluginOperation: jest.fn(async () => current),
  };
  const notices: SettingsNotice[] = [];
  const plugins = new OmpPlugins(() => api, (notice) => notices.push(notice), clock.timers);
  await plugins.start('upgrade', 'omp-x');
  await clock.tick();
  expect(notices).toEqual([]);
  current = { ...current, status: 'failed', error: 'boom' };
  await clock.tick();
  expect(notices).toEqual([{ status: 'danger', title: expect.stringContaining('boom') }]);
  expect(api.listOmpPlugins).toHaveBeenCalledTimes(1);
  plugins.dispose();
});
