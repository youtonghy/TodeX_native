import { ConnectionError, ConnectionErrorType } from '@todex/protocol/connectionError';
import type { CliInstructionsDocument, CliSettingsDocument, CliUpgradeOperation, CliVersionInfo, InstructionPreset } from '@todex/protocol/v2';
import {
  CLI_SETTINGS,
  CliInstructions,
  CliManager,
  POLL_MS,
  applyMergePatch,
  canUpgrade,
  envFromRows,
  envRows,
  fieldId,
  mergePatch,
  saveCliSettings,
  setAt,
  type CliApi,
  type InstructionsApi,
  type SettingsNotice,
} from './cliSettings';

const flush = async () => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

function conflict(): ConnectionError {
  const error = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'stale', 'HTTP 409');
  error.httpStatus = 409;
  return error;
}

test('the form sends only what changed as a merge patch, and removals reach null', () => {
  const saved = { model: 'opus', permissions: { allow: ['Read'], deny: ['Bash'] }, hooks: { PreToolUse: [] } };
  let draft = setAt(saved, ['permissions', 'deny'], undefined);
  draft = setAt(draft, ['theme'], 'dark');
  const patch = mergePatch(saved, draft);
  expect(patch).toEqual({ permissions: { deny: null }, theme: 'dark' });
  expect(applyMergePatch(saved, patch)).toEqual(draft);
  // Removing the last key of an object removes the object.
  expect(setAt({ sandbox: { enabled: true } }, ['sandbox', 'enabled'], undefined)).toEqual({});
});

test('environment rows round-trip; blank names drop and an empty map is removed', () => {
  const settings = { env: { API_URL: 'https://x', RETRIES: 3 } };
  expect(envRows(settings, ['env'])).toEqual([{ name: 'API_URL', value: 'https://x' }, { name: 'RETRIES', value: '3' }]);
  expect(envFromRows([{ name: ' A ', value: '1' }, { name: '', value: 'x' }])).toEqual({ A: '1' });
  expect(envFromRows([])).toBeUndefined();
});

test('every schema field has a distinct id per CLI', () => {
  for (const schema of Object.values(CLI_SETTINGS)) {
    const ids = schema.groups.flatMap((group) => group.fields.map((field) => fieldId(field.path)));
    expect(new Set(ids).size).toBe(ids.length);
  }
});

const doc = (revision: string, settings: Record<string, unknown>): CliSettingsDocument => ({ path: '/h/.claude/settings.json', format: 'json', exists: true, revision, text: JSON.stringify(settings), settings });

test('saving on a stale revision reloads and replays the edits on top', async () => {
  const api = {
    patchCliSettings: jest.fn(async () => { throw conflict(); }),
    getCliSettings: jest.fn(async () => doc('r2', { model: 'sonnet', theme: 'light' })),
  };
  const result = await saveCliSettings(api, 'claude-code', doc('r1', { model: 'opus' }), { theme: 'dark' });
  expect(result).toEqual({ kind: 'conflict', doc: doc('r2', { model: 'sonnet', theme: 'light' }), draft: { model: 'sonnet', theme: 'dark' } });
  expect(api.patchCliSettings).toHaveBeenCalledWith('claude-code', 'r1', { theme: 'dark' });

  const ok = { patchCliSettings: jest.fn(async () => doc('r3', {})), getCliSettings: jest.fn() };
  await expect(saveCliSettings(ok, 'codex', doc('r1', {}), { model: 'x' })).resolves.toEqual({ kind: 'saved', doc: doc('r3', {}) });
  const broken = { patchCliSettings: jest.fn(async () => { throw new Error('disk full'); }), getCliSettings: jest.fn() };
  await expect(saveCliSettings(broken, 'codex', doc('r1', {}), {})).rejects.toThrow('disk full');
});

const cli = (patch: Partial<CliVersionInfo> & { id: string }): CliVersionInfo => ({
  name: patch.id, installed: true, status: 'upToDate', kind: 'managed', upgradeSupported: true, installSupported: true, ...patch,
} as CliVersionInfo);

function manager(initial: CliVersionInfo[]) {
  const timers: { callback: () => void; ms: number }[] = [];
  let clis = initial;
  const operations = new Map<string, CliUpgradeOperation>();
  const api: CliApi = {
    listCliVersions: jest.fn(async () => ({ clis, checkedAt: '2026-01-01T00:00:00Z' })),
    upgradeCli: jest.fn(async (provider) => {
      const operation: CliUpgradeOperation = { id: `op-${provider}`, provider, action: 'upgrade', status: 'running', startedAt: '' };
      operations.set(operation.id, operation);
      return operation;
    }),
    installCli: jest.fn(async (provider) => {
      const operation: CliUpgradeOperation = { id: `op-${provider}`, provider, action: 'install', status: 'running', startedAt: '' };
      operations.set(operation.id, operation);
      return operation;
    }),
    getCliUpgrade: jest.fn(async (id) => {
      const operation = operations.get(id);
      if (!operation) throw new Error('gone');
      return operation;
    }),
  };
  const notices: SettingsNotice[] = [];
  const cliManager = new CliManager(() => api, (notice) => notices.push(notice), {
    setTimeout: (callback, ms) => { timers.push({ callback, ms }); return timers.length; },
    clearTimeout: () => undefined,
  });
  const tick = async () => {
    const timer = timers.shift();
    timer?.callback();
    await flush();
    return timer;
  };
  return { api, cliManager, notices, timers, tick, operations, setClis: (next: CliVersionInfo[]) => { clis = next; } };
}

test('update all upgrades the CLIs with a known newer release; polling reports each result once', async () => {
  const { api, cliManager, notices, tick, operations, setClis } = manager([
    cli({ id: 'codex', name: 'Codex', status: 'updateAvailable', currentVersion: '1', latestVersion: '2' }),
    cli({ id: 'pi', name: 'Pi', status: 'updateAvailable', managedBy: 'image' }),
    cli({ id: 'claude-code', name: 'Claude Code', status: 'unknown' }),
  ]);
  await cliManager.refresh();
  expect(cliManager.updatable().map((item) => item.id)).toEqual(['codex']);
  expect(canUpgrade(cliManager.state.get().clis[2] as CliVersionInfo)).toBe(true);
  cliManager.updateAll();
  await flush();
  expect(api.upgradeCli).toHaveBeenCalledTimes(1);
  expect(cliManager.isBusy('codex')).toBe(true);
  // Still running: polled again.
  expect((await tick())?.ms).toBe(POLL_MS);
  expect(notices).toEqual([]);
  operations.set('op-codex', { id: 'op-codex', provider: 'codex', action: 'upgrade', status: 'succeeded', startedAt: '', currentVersion: '2' });
  setClis([cli({ id: 'codex', name: 'Codex', currentVersion: '2' })]);
  await tick();
  expect(notices).toEqual([{ status: 'success', title: expect.stringContaining('Codex') }]);
  expect(cliManager.isBusy('codex')).toBe(false);
  expect(cliManager.state.get().clis[0]?.currentVersion).toBe('2');
  // Nothing runs: no further poll.
  await tick();
  expect(api.getCliUpgrade).toHaveBeenCalledTimes(2);
});

test('a failed poll is reported once and retried more slowly; a failed install start is reported', async () => {
  const { api, cliManager, notices, tick, timers } = manager([cli({ id: 'codex', name: 'Codex', status: 'notInstalled', installed: false })]);
  await cliManager.refresh();
  await cliManager.start('codex', 'install');
  (api.getCliUpgrade as jest.Mock).mockRejectedValue(new Error('offline'));
  await tick();
  await tick();
  expect(notices.filter((notice) => notice.status === 'danger')).toHaveLength(1);
  expect(timers[0]?.ms).toBe(2500);

  const other = manager([cli({ id: 'pi', name: 'Pi', status: 'notInstalled' })]);
  (other.api.installCli as jest.Mock).mockRejectedValueOnce(new Error('no space'));
  await other.cliManager.refresh();
  await other.cliManager.start('pi', 'install');
  expect(other.notices).toEqual([{ status: 'danger', title: expect.stringContaining('no space') }]);
  expect(other.cliManager.isBusy('pi')).toBe(false);
});

test('a running operation from another client is picked up and a disposed manager stops polling', async () => {
  const { api, cliManager, timers } = manager([cli({ id: 'codex' })]);
  (api.listCliVersions as jest.Mock).mockResolvedValueOnce({
    clis: [cli({ id: 'codex' })], checkedAt: '', activeOperations: [{ id: 'op-x', provider: 'codex', status: 'running', startedAt: '' }],
  });
  await cliManager.refresh();
  expect(cliManager.isBusy('codex')).toBe(true);
  expect(timers).toHaveLength(1);
  cliManager.dispose();
  timers.shift()?.callback();
  await flush();
  expect(api.getCliUpgrade).not.toHaveBeenCalled();
});

const instructionsDoc = (patch: Partial<CliInstructionsDocument> = {}): CliInstructionsDocument => ({
  path: '/h/.codex/AGENTS.md', exists: true, revision: 'r1', text: 'own text', drifted: false, ...patch,
});
const preset = (patch: Partial<InstructionPreset> = {}): InstructionPreset => ({
  id: 'p1', name: 'Team', text: 'preset text', revision: 1, updatedAt: 0, usedBy: [], ...patch,
});

function instructions(file = instructionsDoc(), presets = [preset()]) {
  let current = file;
  const api: InstructionsApi = {
    getCliInstructions: jest.fn(async () => current),
    listInstructionPresets: jest.fn(async () => ({ presets })),
    writeCliInstructions: jest.fn(async (_provider, _revision, text) => { current = { ...current, text, revision: 'r2' }; return current; }),
    setCliInstructionsSource: jest.fn(async (_provider, _revision, presetId) => {
      current = { ...current, ...(presetId ? { presetId, text: presets.find((item) => item.id === presetId)?.text ?? '' } : { presetId: undefined }) };
      return current;
    }),
    createInstructionPreset: jest.fn(async (name, text) => preset({ id: 'p2', name, text })),
    updateInstructionPreset: jest.fn(async (id, _revision, name, text) => ({ preset: preset({ id, name, text }), sync: [{ provider: 'pi' as const, status: 'drifted' as const }] })),
  };
  const notices: SettingsNotice[] = [];
  return { api, notices, model: new CliInstructions('codex', () => api, (notice) => notices.push(notice)) };
}

test('own text is saved in place; following a preset over own text asks first', async () => {
  const { api, model, notices } = instructions();
  await model.load();
  expect(model.state.get().draft).toBe('own text');
  model.setDraft('edited');
  expect(model.canSave()).toBe(true);
  await model.save();
  expect(api.writeCliInstructions).toHaveBeenCalledWith('codex', 'r1', 'edited');
  expect(notices[0]?.status).toBe('success');

  model.chooseSource('p1');
  expect(model.state.get().pendingPreset).toBe('p1');
  expect(api.setCliInstructionsSource).not.toHaveBeenCalled();
  await model.applySource('p1');
  expect(model.state.get().draft).toBe('preset text');
  expect(model.editingPreset()).toBe(true);

  // Editing a followed preset updates the preset and reports drifted files.
  model.setDraft('new preset text');
  await model.save();
  expect(api.updateInstructionPreset).toHaveBeenCalledWith('p1', 1, 'Team', 'new preset text');
  expect(notices.map((notice) => notice.status)).toEqual(['success', 'success', 'warning']);
});

test('a conflicting write reloads with the draft kept', async () => {
  const { api, model, notices } = instructions();
  await model.load();
  model.setDraft('mine');
  (api.writeCliInstructions as jest.Mock).mockRejectedValueOnce(conflict());
  await expect(model.save()).resolves.toBe(false);
  expect(model.state.get().draft).toBe('mine');
  expect(notices).toEqual([{ status: 'warning', title: expect.any(String) }]);
});
