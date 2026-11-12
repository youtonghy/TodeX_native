import { ConnectionError, ConnectionErrorType } from '@todex/protocol/connectionError';
import { PI_SECRET_PLACEHOLDER, type PiPackageOperation, type PiPluginConfigDocument, type PiPluginList } from '@todex/protocol/v2';
import type { AppStateStatus } from 'react-native';
import { setAt, type SettingsNotice } from './cliSettings';
import {
  PI_PLUGIN_PAGES,
  PiPluginConfigEditor,
  PiPlugins,
  piModelChoices,
  piPackageName,
  piPackagesByCategory,
  type PiPluginConfigApi,
  type PiPluginsApi,
} from './piPlugins';
import { PLUGIN_POLL_MS } from './pluginOperations';

const flush = async () => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

function conflict(): ConnectionError {
  const error = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'stale', 'HTTP 409');
  error.httpStatus = 409;
  return error;
}

const list = (revision: string): PiPluginList => ({
  settingsPath: '/h/.pi/agent/settings.json',
  revision,
  packages: [
    { source: 'npm:pi-exa@1.0.0', state: 'enabled' },
    { source: 'git:example/thing', state: 'disabled', name: 'thing' },
    { source: 'npm:@gotgenes/pi-permission-system', state: 'enabled' },
  ],
  builtins: [{ id: 'mcp', enabled: false }],
});

function timers() {
  const queue: { callback: () => void; ms: number; id: number }[] = [];
  let next = 0;
  return {
    queue,
    timers: {
      setTimeout: (callback: () => void, ms: number) => { next += 1; queue.push({ callback, ms, id: next }); return next; },
      clearTimeout: (handle: unknown) => {
        const index = queue.findIndex((item) => item.id === handle);
        if (index >= 0) queue.splice(index, 1);
      },
    },
    tick: async () => {
      const timer = queue.shift();
      timer?.callback();
      await flush();
      return timer;
    },
  };
}

function appState(initial: AppStateStatus = 'active') {
  let listener: ((state: AppStateStatus) => void) | null = null;
  const source = {
    currentState: initial,
    addEventListener: (_type: 'change', next: (state: AppStateStatus) => void) => {
      listener = next;
      return { remove: () => { listener = null; } };
    },
  };
  return { source, emit: (state: AppStateStatus) => listener?.(state) };
}

test('packages are named and grouped by known category', () => {
  expect(piPackageName({ source: 'npm:pi-exa@1.0.0', state: 'enabled' })).toBe('pi-exa');
  expect(piPackageName({ source: 'npm:@scope/x', state: 'enabled' })).toBe('@scope/x');
  expect(piPackageName({ source: 'git:example/thing', state: 'enabled' })).toBeUndefined();
  expect(piPackagesByCategory(list('r1').packages).map(([category, packages]) => [category, packages.length])).toEqual([['security', 1], ['tools', 1], ['other', 1]]);
});

test('model choices are the enabled models without patterns, the default first', () => {
  expect(piModelChoices({ enabledModels: ['anthropic/*', 'openai/gpt-5', 'anthropic/opus'], defaultProvider: 'anthropic', defaultModel: 'opus' }))
    .toEqual(['anthropic/opus', 'openai/gpt-5']);
  expect(piModelChoices(null)).toEqual([]);
});

test('an install is polled every 1.5 s, reported once, and pauses while the app is in the background', async () => {
  const clock = timers();
  const app = appState();
  const operations = new Map<string, PiPackageOperation>();
  const running: PiPackageOperation = { id: 'op1', action: 'install', source: 'npm:pi-exa', status: 'running', startedAt: '' };
  operations.set('op1', running);
  const api: PiPluginsApi = {
    listPiPlugins: jest.fn(async () => list('r1')),
    setPiPluginState: jest.fn(async () => list('r2')),
    startPiPackageOperation: jest.fn(async () => running),
    getPiPackageOperation: jest.fn(async (id: string) => {
      const operation = operations.get(id);
      if (!operation) throw new Error('missing');
      return operation;
    }),
  };
  const notices: SettingsNotice[] = [];
  const plugins = new PiPlugins(() => api, (notice) => notices.push(notice), clock.timers);
  plugins.operation.attach(app.source);
  await plugins.load();
  expect(await plugins.startOperation('install', 'npm:pi-exa')).toBe(true);
  expect(plugins.operation.running()).toBe(true);
  expect(clock.queue[0]?.ms).toBe(PLUGIN_POLL_MS);

  // In the background the timer stops; back in front it reads at once.
  app.emit('background');
  expect(clock.queue).toHaveLength(0);
  app.emit('active');
  expect(clock.queue[0]?.ms).toBe(0);
  await clock.tick();
  expect(api.getPiPackageOperation).toHaveBeenCalledTimes(1);
  expect(clock.queue[0]?.ms).toBe(PLUGIN_POLL_MS);

  operations.set('op1', { ...running, status: 'succeeded' });
  await clock.tick();
  expect(notices).toEqual([{ status: 'success', title: expect.stringContaining('npm:pi-exa') }]);
  expect(api.listPiPlugins).toHaveBeenCalledTimes(2);
  expect(clock.queue).toHaveLength(0);
  plugins.dispose();
});

test('a failed progress read marks the operation failed; a stale switch reloads the list', async () => {
  const clock = timers();
  const api: PiPluginsApi = {
    listPiPlugins: jest.fn(async () => list('r2')),
    setPiPluginState: jest.fn(async () => { throw conflict(); }),
    startPiPackageOperation: jest.fn(async (): Promise<PiPackageOperation> => ({ id: 'op1', action: 'remove', source: 'x', status: 'running', startedAt: '' })),
    getPiPackageOperation: jest.fn(async () => { throw new Error('offline'); }),
  };
  const notices: SettingsNotice[] = [];
  const plugins = new PiPlugins(() => api, (notice) => notices.push(notice), clock.timers);
  await plugins.startOperation('remove', 'x');
  await clock.tick();
  expect(plugins.operation.state.get()).toMatchObject({ status: 'failed', error: 'offline' });
  expect(clock.queue).toHaveLength(0);

  await plugins.load();
  expect(await plugins.toggle({ builtin: 'mcp' }, true)).toBe(false);
  expect(notices).toEqual([{ status: 'warning', title: expect.any(String) }]);
  expect(api.listPiPlugins).toHaveBeenCalledTimes(2);
  expect(plugins.state.get().toggling).toBeUndefined();
});

const configDoc = (revision: string, settings: Record<string, unknown>): PiPluginConfigDocument => ({ plugin: 'web-access', path: '/x.json', exists: true, revision, settings });

test('an untouched secret stays out of the patch; a replaced one is sent', async () => {
  const api: PiPluginConfigApi = {
    getPiPluginConfig: jest.fn(async () => configDoc('r1', { provider: 'exa', exaApiKey: PI_SECRET_PLACEHOLDER })),
    patchPiPluginConfig: jest.fn(async () => configDoc('r2', { provider: 'brave', exaApiKey: PI_SECRET_PLACEHOLDER })),
  };
  const editor = new PiPluginConfigEditor('web-access', () => api, () => undefined);
  await editor.load();
  editor.setDraft((draft) => setAt(draft, ['provider'], 'brave'));
  expect(editor.pending().patch).toEqual({ provider: 'brave' });
  expect(await editor.save('pi-web-access')).toBe(true);
  expect(api.patchPiPluginConfig).toHaveBeenCalledWith('web-access', 'r1', { provider: 'brave' }, []);
  // The saved document keeps the placeholder; nothing is pending.
  expect(editor.state.get().draft.exaApiKey).toBe(PI_SECRET_PLACEHOLDER);
  expect(editor.dirty()).toBe(false);
  editor.setDraft((draft) => setAt(draft, ['braveApiKey'], 'sk-new'));
  expect(editor.pending().patch).toEqual({ braveApiKey: 'sk-new' });
});

test('a stale revision reloads and replays the edits, rule maps replaced whole in their order', async () => {
  const saved = { permission: { '*': 'ask', bash: { 'git *': 'allow', 'rm *': 'deny' } } };
  const latest = { permission: { '*': 'deny', bash: { 'git *': 'allow', 'rm *': 'deny', 'ls *': 'allow' } }, debugLog: true };
  const getPiPluginConfig = jest.fn<Promise<PiPluginConfigDocument>, []>()
    .mockResolvedValueOnce({ ...configDoc('r1', saved), plugin: 'permission-system' })
    .mockResolvedValueOnce({ ...configDoc('r2', latest), plugin: 'permission-system' });
  const api: PiPluginConfigApi = { getPiPluginConfig, patchPiPluginConfig: jest.fn(async () => { throw conflict(); }) };
  const notices: SettingsNotice[] = [];
  const editor = new PiPluginConfigEditor('permission-system', () => api, (notice) => notices.push(notice));
  await editor.load();
  const reordered = { 'rm *': 'deny', 'git *': 'allow' };
  editor.setDraft((draft) => setAt(setAt(draft, ['permission', 'bash'], reordered), ['yoloMode'], true));
  const pending = editor.pending();
  expect(pending.replace).toEqual([['permission', 'bash']]);
  expect(pending.patch).toEqual({ permission: { bash: reordered }, yoloMode: true });

  expect(await editor.save('permission')).toBe(false);
  expect(notices).toEqual([{ status: 'warning', title: expect.any(String) }]);
  const { doc, draft } = editor.state.get();
  expect(doc?.revision).toBe('r2');
  // Changes made elsewhere stay; the edits sit on top, the rule map as edited (order and all).
  expect(draft).toEqual({ permission: { '*': 'deny', bash: reordered }, debugLog: true, yoloMode: true });
  expect(Object.keys((draft.permission as { bash: object }).bash)).toEqual(['rm *', 'git *']);
  expect(editor.dirty()).toBe(true);
});

test('cache-optimizer saves add the version its features need', async () => {
  const api: PiPluginConfigApi = {
    getPiPluginConfig: jest.fn(async () => ({ ...configDoc('r1', { version: 2 }), plugin: 'cache-optimizer' as const })),
    patchPiPluginConfig: jest.fn(async () => ({ ...configDoc('r2', { version: 3 }), plugin: 'cache-optimizer' as const })),
  };
  const editor = new PiPluginConfigEditor('cache-optimizer', () => api, () => undefined);
  await editor.load();
  expect(PI_PLUGIN_PAGES['cache-optimizer'].required).toEqual({ version: 3 });
  editor.setDraft((draft) => setAt(draft, ['features', 'toolOrder'], true));
  await editor.save('cache');
  expect(api.patchPiPluginConfig).toHaveBeenCalledWith('cache-optimizer', 'r1', { features: { toolOrder: true }, version: 3 }, []);
});
