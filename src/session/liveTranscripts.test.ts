import type { ConversationManifest } from '@todex/protocol/v2';
import { LIVE_TRANSCRIPT_MAX_BYTES } from '@todex/protocol/liveTranscript';
import type { ConversationItem } from './conversations';
import { LIVE_TRANSCRIPT_REFRESH_DELAY_MS, LiveTranscripts, type LiveTranscriptDeps } from './liveTranscripts';

const manifest = (): ConversationManifest => ({
  schemaVersion: 3, id: 'x', provider: 'codex', ownerId: 'o', workspace: '/w', workspaceId: 'w1',
  status: 'idle', lastSequence: 0, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z',
});

const item = (id: string, extra: Partial<ConversationItem> = {}): ConversationItem => ({
  backendId: 'b1', id, workspaceId: 'w1', title: id === 'main' ? 'Main' : 'Side', provider: 'codex', status: 'idle',
  lastSequence: 0, createdAt: 1, updatedAt: 2, legacyPlaintext: false, ephemeral: false, manifest: manifest(), ...extra,
});

function memoryKv() {
  const saved = new Map<string, unknown>();
  return { saved, kv: { getJson: async (key: string) => saved.get(key) ?? null, setJson: async (key: string, value: unknown) => { saved.set(key, value); }, remove: async () => {} } };
}

const flush = async () => {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
};

function setup(overrides: Partial<LiveTranscriptDeps> = {}) {
  const items = new Map<string, ConversationItem>([['main', item('main', { lastSequence: 4 })], ['side', item('side')]]);
  const calls: string[] = [];
  let uploads = 0;
  const { kv, saved } = memoryKv();
  const stored = (id: string, name: string, size: number) => ({ uploadId: id, path: `/tmp/todex/file/${id}/${name}`, name, mimeType: 'text/markdown', sizeBytes: size });
  const deps: LiveTranscriptDeps = {
    find: (_backendId, id) => items.get(id),
    sourceSequence: async (_backendId, id) => items.get(id)?.lastSequence ?? 0,
    exportMarkdown: jest.fn(async (_backendId: string, source: ConversationItem, maxBytes: number) => {
      calls.push(`export:${source.id}:${maxBytes}`);
      return `# ${source.title} @${source.lastSequence}`;
    }),
    upload: jest.fn(async (_backendId: string, name: string, markdown: string) => {
      uploads += 1;
      calls.push(`upload:${name}`);
      return stored(`u${uploads}`, name, markdown.length);
    }),
    replace: jest.fn(async (_backendId: string, upload: { uploadId: string; name: string }, markdown: string) => {
      calls.push(`replace:${upload.uploadId}`);
      return stored(upload.uploadId, upload.name, markdown.length);
    }),
    canReplace: () => true,
    refreshable: () => true,
    kv,
    ...overrides,
  };
  return { transcripts: new LiveTranscripts(deps), items, calls, saved, deps };
}

afterEach(() => {
  jest.useRealTimers();
});

test('the source is uploaded once, then replaced at the same path as it moves on', async () => {
  const { transcripts, items, calls } = setup();
  expect(transcripts.link('b1', 'side', 'main')).toBeNull();
  const first = await transcripts.sync('b1', 'side');
  expect(calls).toEqual([`export:main:${LIVE_TRANSCRIPT_MAX_BYTES}`, 'upload:Main (live).md']);
  expect(first?.upload?.path).toBe('/tmp/todex/file/u1/Main (live).md');
  expect(first?.syncedSequence).toBe(4);

  // Up to date: nothing is exported again.
  await transcripts.sync('b1', 'side');
  expect(calls).toHaveLength(2);

  items.set('main', item('main', { lastSequence: 9 }));
  const second = await transcripts.sync('b1', 'side');
  expect(calls.slice(2)).toEqual([`export:main:${LIVE_TRANSCRIPT_MAX_BYTES}`, 'replace:u1']);
  expect(second?.upload?.path).toBe(first?.upload?.path);
  expect(second?.syncedSequence).toBe(9);
});

test('the file is announced until a prompt carried its path', async () => {
  const { transcripts } = setup();
  transcripts.link('b1', 'side', 'main');
  expect(transcripts.promptContent('b1', 'side')).toEqual([]);
  const link = await transcripts.sync('b1', 'side');
  const path = link?.upload?.path ?? '';
  const content = transcripts.promptContent('b1', 'side');
  expect(content).toHaveLength(2);
  expect(content[1]).toEqual({ type: 'file', path, name: 'Main (live).md' });
  transcripts.announced('b1', 'side', path);
  expect(transcripts.promptContent('b1', 'side')).toEqual([]);
});

test('a backend that cannot replace, or a failed replace, starts a new file that is announced again', async () => {
  for (const overrides of [
    { canReplace: () => false },
    { replace: jest.fn(async () => { throw new Error('conflict'); }) },
  ] satisfies Partial<LiveTranscriptDeps>[]) {
    const { transcripts, items, calls } = setup(overrides);
    transcripts.link('b1', 'side', 'main');
    const first = await transcripts.sync('b1', 'side');
    transcripts.announced('b1', 'side', first?.upload?.path ?? '');
    items.set('main', item('main', { lastSequence: 5 }));
    const second = await transcripts.sync('b1', 'side');
    expect(calls.filter((call) => call.startsWith('upload:'))).toHaveLength(2);
    expect(second?.upload?.path).not.toBe(first?.upload?.path);
    expect(transcripts.promptContent('b1', 'side')).toHaveLength(2);
  }
});

test('private, missing and self sources are refused', () => {
  const { transcripts, items } = setup();
  items.set('secret', item('secret', { ephemeral: true }));
  expect(transcripts.link('b1', 'side', 'side')).toBe('self');
  expect(transcripts.link('b1', 'side', 'gone')).toBe('missing');
  expect(transcripts.link('b1', 'side', 'secret')).toBe('private');
  expect(transcripts.linkDraft('b1', 'side:t1', 'secret')).toBe('private');
  expect(transcripts.get('b1', 'side')).toBeUndefined();
});

test('a draft side chat keeps its link until its conversation exists', async () => {
  const { transcripts, saved } = setup();
  expect(transcripts.linkDraft('b1', 'side:t1', 'main')).toBeNull();
  expect(transcripts.getDraft('b1', 'side:t1')).toEqual({ sourceConversationId: 'main', sourceTitle: 'Main' });
  await flush();
  // Drafts are never stored.
  expect(saved.get('liveTranscripts.v1')).toBeUndefined();
  transcripts.adopt('b1', 'side:t1', 'side');
  expect(transcripts.getDraft('b1', 'side:t1')).toBeUndefined();
  expect(transcripts.get('b1', 'side')).toEqual({ sourceConversationId: 'main', sourceTitle: 'Main' });
  await flush();
  expect(saved.get('liveTranscripts.v1')).toEqual({ 'b1:side': { sourceConversationId: 'main', sourceTitle: 'Main' } });
});

test('relinking starts a new file; unlinking during an export keeps it unlinked', async () => {
  const { transcripts, items } = setup();
  items.set('second', item('second', { title: 'Second' }));
  transcripts.link('b1', 'side', 'main');
  const first = await transcripts.sync('b1', 'side');
  transcripts.link('b1', 'side', 'second');
  const next = await transcripts.sync('b1', 'side');
  expect(next?.upload?.name).toBe('Second (live).md');
  expect(next?.upload?.path).not.toBe(first?.upload?.path);

  const syncing = transcripts.sync('b1', 'side');
  items.set('second', item('second', { title: 'Second', lastSequence: 3 }));
  transcripts.unlink('b1', 'side');
  await syncing;
  expect(transcripts.get('b1', 'side')).toBeUndefined();
});

test('one sync per side conversation runs at a time', async () => {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const exportMarkdown = jest.fn(async () => {
    await gate;
    return '# Main';
  });
  const { transcripts } = setup({ exportMarkdown });
  transcripts.link('b1', 'side', 'main');
  const one = transcripts.sync('b1', 'side');
  const two = transcripts.sync('b1', 'side');
  release();
  await Promise.all([one, two]);
  expect(exportMarkdown).toHaveBeenCalledTimes(1);
});

test('stale files of side chats open here refresh after a quiet period', async () => {
  jest.useFakeTimers();
  const refreshable = jest.fn((_backendId: string, id: string) => id === 'side');
  const { transcripts, items, deps } = setup({ refreshable });
  transcripts.link('b1', 'side', 'main');
  await transcripts.sync('b1', 'side');
  items.set('main', item('main', { lastSequence: 6 }));
  transcripts.scheduleRefresh();
  transcripts.scheduleRefresh();
  await jest.advanceTimersByTimeAsync(LIVE_TRANSCRIPT_REFRESH_DELAY_MS - 1);
  expect(deps.replace).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(deps.replace).toHaveBeenCalledTimes(1);
  expect(refreshable).toHaveBeenCalledWith('b1', 'side');
  expect(transcripts.get('b1', 'side')?.syncedSequence).toBe(6);
});

test('links are restored, a deleted side conversation forgets its link, and changes before loading win', async () => {
  const { transcripts, deps } = setup();
  transcripts.link('b1', 'side', 'main');
  await transcripts.sync('b1', 'side');
  await flush();
  const restored = new LiveTranscripts(deps);
  restored.link('b1', 'other', 'main');
  await restored.hydrate();
  expect(restored.get('b1', 'side')).toEqual(transcripts.get('b1', 'side'));
  expect(restored.get('b1', 'other')?.sourceConversationId).toBe('main');
  restored.forget('b1', 'side');
  expect(restored.get('b1', 'side')).toBeUndefined();
});
