import type { WorkspaceRecord } from '@todex/protocol/todex';
import type { ConversationManifest } from '@todex/protocol/v2';
import type { BackendConversations, ConversationItem, WorkspaceItem } from './conversations';
import { validWorktreePath, WorktreeOpener } from './gitWorktree';

const workspace = (id: string, path: string): WorkspaceItem => ({ backendId: 'b', id, name: id, path, sortOrder: 0, createdAt: 0, record: null });

function conversation(id: string, workspaceId: string, updatedAt: number, extra: { ephemeral?: boolean; parent?: string } = {}): ConversationItem {
  const manifest: ConversationManifest = {
    schemaVersion: 3, id, provider: 'codex', ownerId: 'o', workspace: '/w', status: 'idle', lastSequence: 0, createdAt: '', updatedAt: '',
    ...(extra.parent ? { parentConversationId: extra.parent } : {}),
  };
  return {
    backendId: 'b', id, workspaceId, title: id, provider: 'codex', status: 'idle', lastSequence: 0, createdAt: 0, updatedAt,
    legacyPlaintext: false, ephemeral: extra.ephemeral ?? false, manifest,
  };
}

function setup(initial: BackendConversations, backendRecords: Pick<WorkspaceRecord, 'id' | 'path'>[] = []) {
  let data = initial;
  const created: { name: string; path: string }[] = [];
  const records = [...backendRecords];
  const opener = new WorktreeOpener({
    list: {
      data: () => data,
      refresh: async () => {
        data = { ...data, workspaces: [...data.workspaces, ...records.filter((record) => !data.workspaces.some((item) => item.id === record.id)).map((record) => workspace(record.id, record.path))] };
      },
    },
    editor: {
      snapshot: async () => ({ records: records.map((record) => ({ ...record, name: '', sessionId: '', tenantId: '', threadId: '', model: '', reasoningEffort: null, approvalPolicy: 'on-request', sandboxMode: 'workspace-write', createdAt: 0, updatedAt: 0 })) }),
      create: async (_backendId, input) => {
        created.push(input);
        records.push({ id: `ws-${records.length}`, path: input.path });
      },
    },
  });
  return { opener, created };
}

const list = (workspaces: WorkspaceItem[], conversations: ConversationItem[] = []): BackendConversations => ({ workspaces, conversations, loading: false, error: '', loadedAt: 1 });

test('a listed worktree workspace opens its latest listed conversation', async () => {
  const { opener, created } = setup(list([workspace('none', ''), workspace('w1', '/repo/todex/fix')], [
    conversation('old', 'w1', 1),
    conversation('new', 'w1', 5),
    conversation('child', 'w1', 9, { parent: 'new' }),
    conversation('private', 'w1', 9, { ephemeral: true }),
  ]));
  await expect(opener.open('b', '/repo/todex/fix/')).resolves.toEqual({ workspaceId: 'w1', conversationId: 'new' });
  expect(created).toEqual([]);
});

test('a listed workspace without conversations opens a draft', async () => {
  const { opener } = setup(list([workspace('w1', '/repo/todex/fix')]));
  await expect(opener.open('b', '/repo/todex/fix')).resolves.toEqual({ workspaceId: 'w1', conversationId: null });
});

test('an unknown worktree is added once as a workspace named after its folder, then opens a draft', async () => {
  const { opener, created } = setup(list([workspace('w0', '/repo')]));
  const [first, second] = await Promise.all([opener.open('b', '/repo/todex/fix'), opener.open('b', '/repo/todex/fix')]);
  expect(created).toEqual([{ name: 'fix', path: '/repo/todex/fix' }]);
  expect(first).toEqual({ workspaceId: 'ws-0', conversationId: null });
  expect(second).toEqual(first);
});

test('a worktree the backend already holds is not added again', async () => {
  const { opener, created } = setup(list([]), [{ id: 'w9', path: '/repo/todex/fix' }]);
  await expect(opener.open('b', '/repo/todex/fix')).resolves.toEqual({ workspaceId: 'w9', conversationId: null });
  expect(created).toEqual([]);
});

test('relative or empty paths are refused', async () => {
  expect(validWorktreePath('/a')).toBe(true);
  expect(validWorktreePath('C:\\a')).toBe(true);
  expect(validWorktreePath('\\\\host\\share')).toBe(true);
  expect(validWorktreePath('a/b')).toBe(false);
  expect(validWorktreePath(' ')).toBe(false);
  expect(validWorktreePath('/a\0b')).toBe(false);
  const { opener } = setup(list([]));
  await expect(opener.open('b', 'relative')).rejects.toThrow();
});
