import {
  MAX_SIDE_CHATS,
  WorkbenchTabs,
  createAgentBrowserTabWatch,
  createAgentCameraWatch,
  createAgentComputerWatch,
  createRunWatch,
  systemTabsFor,
  takeNewAgentBrowserTab,
  takeNewAgentCameraSession,
  takeNewAgentComputerSession,
  takeNewRuns,
  workbenchScope,
  workbenchScopeFor,
  workbenchTerminalOwner,
  type LiveViewPlacements,
} from './workbenchTabs';

function memoryKv(initial: Record<string, unknown> = {}) {
  const saved = new Map<string, unknown>(Object.entries(initial));
  return { saved, kv: { getJson: async (key: string) => saved.get(key) ?? null, setJson: async (key: string, value: unknown) => { saved.set(key, value); }, remove: async () => {} } };
}

const scope = workbenchScope('b1', 'c1');

function ids() {
  let next = 0;
  return () => String((next += 1));
}

test('tabs are added, selected and closed per conversation, and restored', async () => {
  const { kv, saved } = memoryKv();
  const tabs = new WorkbenchTabs(kv, ids());
  const terminal = tabs.add(scope, 'terminal');
  const files = tabs.add(scope, 'files');
  expect(tabs.get(scope)).toEqual({ items: [terminal, files], activeId: files.id });
  expect(tabs.get(workbenchScope('b1', 'c2')).items).toEqual([]);

  tabs.close(scope, files.id);
  expect(tabs.get(scope)).toEqual({ items: [terminal], activeId: terminal.id });

  // A system tab is selected for this visit only.
  tabs.select(scope, 'subagents');
  expect(tabs.get(scope).activeId).toBe('subagents');
  expect(saved.get(`workbench.tabs.v1:${scope}`)).toEqual({ items: [terminal], activeId: '' });

  const restored = new WorkbenchTabs(kv);
  await restored.hydrate(scope);
  expect(restored.get(scope)).toEqual({ items: [terminal], activeId: '' });
});

test('stored tabs drop unknown types and duplicates; changes before hydration win', async () => {
  const { kv } = memoryKv({
    [`workbench.tabs.v1:${scope}`]: { items: [{ id: 'a', type: 'terminal' }, { id: 'a', type: 'files' }, { id: 'b', type: 'remote-files' }], activeId: 'a' },
  });
  const tabs = new WorkbenchTabs(kv, ids());
  await tabs.hydrate(scope);
  expect(tabs.get(scope)).toEqual({ items: [{ id: 'a', type: 'terminal' }], activeId: 'a' });

  const early = new WorkbenchTabs(kv, ids());
  const hydrating = early.hydrate(scope);
  early.add(scope, 'git-diff');
  await hydrating;
  expect(early.get(scope).items.map((item) => item.type)).toEqual(['git-diff']);
});

test('side chats are capped, stored once sent, and one conversation shows in one tab', async () => {
  const { kv, saved } = memoryKv();
  const tabs = new WorkbenchTabs(kv, ids());
  const draftId = tabs.addChat(scope)?.id ?? '';
  expect(draftId).not.toBe('');
  // A draft side chat lives in memory only.
  expect(tabs.get(scope).items).toHaveLength(1);
  expect(saved.get(`workbench.tabs.v1:${scope}`)).toEqual({ items: [], activeId: '' });

  expect(tabs.setChat(scope, draftId, 'c9')).toBe(draftId);
  expect(saved.get(`workbench.tabs.v1:${scope}`)).toEqual({ items: [{ id: draftId, type: 'chat', conversationId: 'c9' }], activeId: draftId });

  // Another tab picking the same conversation selects the first one instead.
  const secondId = tabs.addChat(scope)?.id ?? '';
  expect(tabs.setChat(scope, secondId, 'c9')).toBe(draftId);
  expect(tabs.get(scope).activeId).toBe(draftId);
  expect(tabs.get(scope).items.find((item) => item.id === secondId)?.conversationId).toBeUndefined();

  // Back to a draft in place.
  tabs.setChat(scope, draftId, undefined);
  expect(tabs.get(scope).items.find((item) => item.id === draftId)?.conversationId).toBeUndefined();

  for (let index = tabs.get(scope).items.length; index < MAX_SIDE_CHATS; index += 1) expect(tabs.addChat(scope)).not.toBeNull();
  expect(tabs.addChat(scope)).toBeNull();

  // Restoring drops chat tabs without a conversation.
  const { kv: stored } = memoryKv({
    [`workbench.tabs.v1:${scope}`]: { items: [{ id: 'x', type: 'chat', conversationId: 'c3' }, { id: 'y', type: 'chat' }], activeId: 'x' },
  });
  const restored = new WorkbenchTabs(stored);
  await restored.hydrate(scope);
  expect(restored.get(scope)).toEqual({ items: [{ id: 'x', type: 'chat', conversationId: 'c3' }], activeId: 'x' });
});

test('system tabs follow the runtime runs and where the live views show', () => {
  const workbench: LiveViewPlacements = { browser: 'workbench', computer: 'workbench', camera: 'workbench' };
  const composer: LiveViewPlacements = { browser: 'composer', computer: 'composer', camera: 'composer' };
  expect(systemTabsFor(null, workbench)).toEqual([]);
  const idle = { subagents: [], agentCalls: [], sshExecs: [], desktopBrowser: { granted: false, actions: [] }, desktopComputer: { active: false, actions: [] }, desktopCamera: { active: false } };
  expect(systemTabsFor(idle, workbench)).toEqual([]);
  const run = { id: 'r', conversationId: 'c1', title: '', task: '', status: 'running' as const };
  expect(systemTabsFor({ ...idle, subagents: [run] }, workbench)).toEqual(['subagents']);
  const busy = { ...idle, desktopBrowser: { granted: true, tabOpen: true, actions: [] }, desktopComputer: { active: false, awaitingHost: true, actions: [] } };
  expect(systemTabsFor(busy, workbench)).toEqual(['agent-browser', 'agent-computer']);
  // Live views above the composer leave the workbench.
  expect(systemTabsFor(busy, composer)).toEqual([]);
  expect(systemTabsFor(busy, { browser: 'composer', computer: 'workbench', camera: 'workbench' })).toEqual(['agent-computer']);
  // The camera's tab stays after a recording ended, to say how it ended.
  const ended = { sessionId: 's1', reason: 'agent', frames: 12, durationMs: 9000, time: '' };
  expect(systemTabsFor({ ...idle, desktopCamera: { active: true, sessionId: 's1' } }, workbench)).toEqual(['agent-camera']);
  expect(systemTabsFor({ ...idle, desktopCamera: { active: false, lastEnded: ended } }, workbench)).toEqual(['agent-camera']);
  expect(systemTabsFor({ ...idle, desktopCamera: { active: true, sessionId: 's1' } }, composer)).toEqual([]);
});

test('a new camera recording is reported once; history only seeds it', () => {
  const watch = createAgentCameraWatch();
  const runtime = (state: { active: boolean; sessionId?: string }, appliedSequence: number) => ({ desktopCamera: state, appliedSequence });
  // Already recording when the conversation became the viewed one.
  expect(takeNewAgentCameraSession(watch, 'c1', runtime({ active: true, sessionId: 's1' }, 10))).toBe(false);
  expect(takeNewAgentCameraSession(watch, 'c1', runtime({ active: true, sessionId: 's1' }, 11))).toBe(false);
  expect(takeNewAgentCameraSession(watch, 'c1', runtime({ active: false, sessionId: 's1' }, 12))).toBe(false);
  expect(takeNewAgentCameraSession(watch, 'c1', runtime({ active: true, sessionId: 's2' }, 13))).toBe(true);
  // A session following straight on another is new too.
  expect(takeNewAgentCameraSession(watch, 'c1', runtime({ active: true, sessionId: 's3' }, 14))).toBe(true);
  // Paged-in history does not advance the sequence.
  expect(takeNewAgentCameraSession(watch, 'c1', runtime({ active: true, sessionId: 's4' }, 14))).toBe(false);
  expect(takeNewAgentCameraSession(watch, 'c2', runtime({ active: true, sessionId: 's5' }, 20))).toBe(false);
});

test('a Computer Use session or host confirmation starting is reported once; history only seeds it', () => {
  const watch = createAgentComputerWatch();
  const runtime = (state: { active: boolean; awaitingHost?: boolean }, appliedSequence: number) => ({ desktopComputer: { ...state, actions: [] }, appliedSequence });
  // Already active when the conversation became the viewed one.
  expect(takeNewAgentComputerSession(watch, 'c1', runtime({ active: true }, 10))).toBe(false);
  expect(takeNewAgentComputerSession(watch, 'c1', runtime({ active: false }, 11))).toBe(false);
  expect(takeNewAgentComputerSession(watch, 'c1', runtime({ active: false, awaitingHost: true }, 12))).toBe(true);
  // Granted: still the same use.
  expect(takeNewAgentComputerSession(watch, 'c1', runtime({ active: true }, 13))).toBe(false);
  expect(takeNewAgentComputerSession(watch, 'c1', runtime({ active: false }, 14))).toBe(false);
  // Paged-in history does not advance the sequence.
  expect(takeNewAgentComputerSession(watch, 'c1', runtime({ active: true }, 14))).toBe(false);
  expect(takeNewAgentComputerSession(watch, 'c2', runtime({ active: true }, 20))).toBe(false);
});

test('a new agent browser tab lifetime is reported once; history only seeds it', () => {
  const watch = createAgentBrowserTabWatch();
  const runtime = (tabSince: string | undefined, appliedSequence: number) => ({ desktopBrowser: { granted: true, tabSince, actions: [] }, appliedSequence });
  expect(takeNewAgentBrowserTab(watch, 'c1', runtime('a1', 10))).toBe(false);
  expect(takeNewAgentBrowserTab(watch, 'c1', runtime('a1', 11))).toBe(false);
  expect(takeNewAgentBrowserTab(watch, 'c1', runtime('a2', 12))).toBe(true);
  expect(takeNewAgentBrowserTab(watch, 'c1', runtime('a2', 13))).toBe(false);
  // Paged-in history does not advance the sequence.
  expect(takeNewAgentBrowserTab(watch, 'c1', runtime('a3', 13))).toBe(false);
  expect(takeNewAgentBrowserTab(watch, 'c2', runtime('b1', 20))).toBe(false);
});

test('only runs that arrive while the conversation is viewed are new', () => {
  const watch = createRunWatch();
  // The first runtime (history) only seeds the known runs.
  expect(takeNewRuns(watch, 'c1', [{ id: 'old' }], 10)).toEqual([]);
  expect(takeNewRuns(watch, 'c1', [{ id: 'old' }, { id: 'new' }], 11)).toEqual([{ id: 'new' }]);
  expect(takeNewRuns(watch, 'c1', [{ id: 'old' }, { id: 'new' }], 12)).toEqual([]);
  // Older history paged in (no newer sequence) is not new.
  expect(takeNewRuns(watch, 'c1', [{ id: 'paged' }, { id: 'old' }, { id: 'new' }], 12)).toEqual([]);
  // Switching conversations seeds again.
  expect(takeNewRuns(watch, 'c2', [{ id: 'x' }], 3)).toEqual([]);
});

test('a file opens in the first Files tab, or a new one, and is remembered', async () => {
  const stored: Record<string, unknown> = {};
  const tabs = new WorkbenchTabs({
    getJson: async (key) => stored[key] ?? null,
    setJson: async (key, value) => { stored[key] = value; },
    remove: async () => undefined,
  }, () => 'x');
  const scope = workbenchScope('b', 'c');
  tabs.add(scope, 'terminal');
  tabs.openFile(scope, '/w/a.ts');
  expect(tabs.get(scope)).toEqual({ items: [{ id: 'terminal-x', type: 'terminal' }, { id: 'files-x', type: 'files', path: '/w/a.ts' }], activeId: 'files-x' });
  tabs.select(scope, 'terminal-x');
  tabs.openFile(scope, '/w/b.ts');
  expect(tabs.get(scope).items[1]).toEqual({ id: 'files-x', type: 'files', path: '/w/b.ts' });
  expect(tabs.get(scope).activeId).toBe('files-x');
  const reloaded = new WorkbenchTabs({ getJson: async (key) => stored[key] ?? null, setJson: async () => undefined, remove: async () => undefined });
  await reloaded.hydrate(scope);
  expect(reloaded.get(scope).items[1].path).toBe('/w/b.ts');
});

test('a browser tab remembers its loopback page', async () => {
  const stored: Record<string, unknown> = {};
  const tabs = new WorkbenchTabs({
    getJson: async (key) => stored[key] ?? null,
    setJson: async (key, value) => { stored[key] = value; },
    remove: async () => undefined,
  }, () => 'x');
  const scope = workbenchScope('b', 'c');
  tabs.add(scope, 'browser');
  tabs.setUrl(scope, 'browser-x', 'http://localhost:5173/app');
  expect(tabs.get(scope).items[0]).toEqual({ id: 'browser-x', type: 'browser', url: 'http://localhost:5173/app' });
  const reloaded = new WorkbenchTabs({ getJson: async (key) => stored[key] ?? null, setJson: async () => undefined, remove: async () => undefined });
  await reloaded.hydrate(scope);
  expect(reloaded.get(scope).items[0].url).toBe('http://localhost:5173/app');
  stored[`workbench.tabs.v1:${scope}`] = { items: [{ id: 'browser-y', type: 'browser', url: 'https://example.com/' }], activeId: '' };
  const offsite = new WorkbenchTabs({ getJson: async (key) => stored[key] ?? null, setJson: async () => undefined, remove: async () => undefined });
  await offsite.hydrate(scope);
  expect(offsite.get(scope).items).toEqual([{ id: 'browser-y', type: 'browser' }]);
});

test('a shared workbench is keyed by workspace, its terminals named after it; no workspace keeps its own', () => {
  const a = { backendId: 'b1', conversationId: 'c1', workspaceId: 'w1' };
  const b = { backendId: 'b1', conversationId: 'c2', workspaceId: 'w1' };
  expect(workbenchScopeFor(a, 'conversation')).toBe(workbenchScope('b1', 'c1'));
  expect(workbenchScopeFor(a, 'conversation')).not.toBe(workbenchScopeFor(b, 'conversation'));
  expect(workbenchScopeFor(a, 'workspace')).toBe(workbenchScopeFor(b, 'workspace'));
  expect(workbenchScopeFor(a, 'workspace')).not.toBe(workbenchScopeFor({ ...a, backendId: 'b2' }, 'workspace'));
  // Never the same key as a conversation's own workbench.
  expect(workbenchScopeFor(a, 'workspace')).not.toBe(workbenchScope('b1', 'w1'));
  expect(workbenchScopeFor({ ...a, workspaceId: '' }, 'workspace')).toBe(workbenchScope('b1', 'c1'));

  expect(workbenchTerminalOwner(a, 'conversation')).toBe('c1');
  expect(workbenchTerminalOwner(a, 'workspace')).toBe(workbenchTerminalOwner(b, 'workspace'));
  expect(workbenchTerminalOwner({ ...a, workspaceId: '' }, 'workspace')).toBe('c1');
});

test('a workspace HTML file opens in the browser tab and gives way to a page address', async () => {
  const { kv, saved } = memoryKv();
  const tabs = new WorkbenchTabs(kv, ids());
  tabs.openWebFile(scope, '/w/index.html');
  const [browser] = tabs.get(scope).items;
  expect(browser).toEqual({ id: 'browser-1', type: 'browser', file: '/w/index.html' });
  expect(tabs.get(scope).activeId).toBe('browser-1');

  tabs.add(scope, 'terminal');
  tabs.openWebFile(scope, '/w/other.html');
  expect(tabs.get(scope).items[0]).toEqual({ id: 'browser-1', type: 'browser', file: '/w/other.html' });
  expect(tabs.get(scope).activeId).toBe('browser-1');

  await Promise.resolve();
  const restored = new WorkbenchTabs(memoryKv(Object.fromEntries(saved)).kv, ids());
  await restored.hydrate(scope);
  expect(restored.get(scope).items[0]).toEqual({ id: 'browser-1', type: 'browser', file: '/w/other.html' });

  tabs.setUrl(scope, 'browser-1', 'http://127.0.0.1:5173/');
  expect(tabs.get(scope).items[0]).toEqual({ id: 'browser-1', type: 'browser', url: 'http://127.0.0.1:5173/' });
});

test('openBrowserUrl opens/reuses the browser tab for loopback URLs and openChat dedupes side chats up to MAX_SIDE_CHATS', () => {
  const { kv } = memoryKv();
  const tabs = new WorkbenchTabs(kv, ids());
  tabs.openWebFile(scope, '/w/index.html');
  tabs.openBrowserUrl(scope, 'https://example.com/');
  expect(tabs.get(scope).items[0]).toEqual({ id: 'browser-1', type: 'browser', file: '/w/index.html' });

  tabs.openBrowserUrl(scope, 'http://localhost:3000/app');
  expect(tabs.get(scope).items[0]).toEqual({ id: 'browser-1', type: 'browser', url: 'http://localhost:3000/app' });
  expect(tabs.get(scope).activeId).toBe('browser-1');

  const c1 = tabs.openChat(scope, 'child-1');
  expect(c1?.conversationId).toBe('child-1');
  expect(tabs.get(scope).activeId).toBe(c1?.id);
  // Re-opening selects the existing tab rather than opening a duplicate.
  expect(tabs.openChat(scope, 'child-1')?.id).toBe(c1?.id);
  expect(tabs.openChat(scope, 'child-2')?.conversationId).toBe('child-2');
  expect(tabs.openChat(scope, 'child-3')?.conversationId).toBe('child-3');
  expect(tabs.openChat(scope, 'child-4')?.conversationId).toBe('child-4');
  // Beyond MAX_SIDE_CHATS (4) refuses to open a fifth tab.
  expect(tabs.openChat(scope, 'child-5')).toBeNull();
});
