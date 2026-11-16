import type { ConversationManifest } from '@todex/protocol/v2';
import type { WorkspaceRecord } from '@todex/protocol/todex';
import { NONE_WORKSPACE_ID, type BackendConversations, type ConversationItem, type ConversationStatus, type WorkspaceItem } from './conversations';
import { buildSidebarTree, createSidebarTreeBuilder, folderStatuses, nodeWorkspaces, type GroupNode, type SidebarTreeOptions, type TagNode, type TreeNode } from './sidebarTree';

const record = (id: string, extra: Partial<WorkspaceRecord> = {}): WorkspaceRecord => ({
  id, name: id, path: `/w/${id}`, sessionId: '', tenantId: 'local', threadId: '', model: '', approvalPolicy: '', sandboxMode: '',
  createdAt: 0, updatedAt: 0, ...extra,
});

const workspace = (value: WorkspaceRecord): WorkspaceItem => ({
  backendId: 'b1', id: value.id, name: value.name, path: value.path, sortOrder: value.sortOrder ?? 0, createdAt: value.createdAt, record: value,
});

const NONE: WorkspaceItem = { backendId: 'b1', id: NONE_WORKSPACE_ID, name: '', path: '', sortOrder: -1, createdAt: 0, record: null };

const manifest = (id: string): ConversationManifest => ({
  schemaVersion: 3, id, provider: 'codex', ownerId: 'o', workspace: '', status: 'idle', lastSequence: 1, createdAt: '', updatedAt: '',
});

const conversation = (id: string, workspaceId: string, status: ConversationStatus = 'idle', title = id): ConversationItem => ({
  backendId: 'b1', id, workspaceId, title, provider: 'codex', status, lastSequence: 1, createdAt: 0, updatedAt: 0,
  legacyPlaintext: false, ephemeral: false, manifest: manifest(id),
});

const data = (workspaces: WorkspaceRecord[], conversations: ConversationItem[]): BackendConversations => ({
  workspaces: [NONE, ...workspaces.map(workspace)], conversations, loading: false, error: '', loadedAt: 1,
});

// c1 and c2 were opened on this device before their latest event, so a failure there is an issue.
const options = (extra: Partial<SidebarTreeOptions> = {}): SidebarTreeOptions => ({
  pins: new Set(), seen: { 'b1:c1': 0, 'b1:c2': 0 }, query: '', tagView: false, labels: { noWorkspace: 'No workspace', unnamedGroup: 'New group', untagged: 'Untagged' }, ...extra,
});

const shape = (nodes: TreeNode[]): unknown[] => nodes.map((node) => (node.kind === 'workspace'
  ? node.workspace.id
  : node.kind === 'group'
    ? { group: node.name, workspaces: node.workspaces.map((item) => item.workspace.id) }
    : { tag: node.tag, entries: shape(node.entries) }));

const sample = data([
  record('api', { sortOrder: 2, groupId: 'g1', groupName: 'Backend', groupTags: ['work'] }),
  record('web', { sortOrder: 1, tags: ['work', 'ui'] }),
  record('db', { sortOrder: 3, groupId: 'g1', tags: ['infra'] }),
  record('solo', { sortOrder: 4, groupId: 'g2', groupName: 'Lonely' }),
  record('notes', { sortOrder: 5 }),
], [
  conversation('c1', 'api', 'running'),
  conversation('c2', 'db', 'failed'),
  conversation('c3', 'web', 'idle', 'Fix the login page'),
  conversation('c4', NONE_WORKSPACE_ID, 'idle', 'scratch login'),
]);

test('None comes first, then lone workspaces and groups in the desktop order', () => {
  expect(shape(buildSidebarTree(sample, options()))).toEqual([
    NONE_WORKSPACE_ID,
    'web',
    { group: 'Backend', workspaces: ['api', 'db'] },
    // A group of one is a plain workspace.
    'solo',
    'notes',
  ]);
});

test('workspaces and folded groups carry their most urgent status', () => {
  const tree = buildSidebarTree(sample, options());
  const group = tree.find((node): node is GroupNode => node.kind === 'group');
  expect(group?.workspaces.map((node) => node.status)).toEqual(['working', 'issue']);
  expect(group && folderStatuses(group.workspaces)).toEqual(['working', 'issue']);
});

test('the tag view lists a group under its tags and a workspace under its own, the untagged rest last', () => {
  const tree = buildSidebarTree(sample, options({ tagView: true }));
  expect(shape(tree)).toEqual([
    NONE_WORKSPACE_ID,
    { tag: 'infra', entries: ['db'] },
    { tag: 'ui', entries: ['web'] },
    { tag: 'work', entries: ['web', { group: 'Backend', workspaces: ['api', 'db'] }] },
    { tag: null, entries: ['solo', 'notes'] },
  ]);
  const keys = tree.flatMap((node) => (node.kind === 'tag' ? nodeWorkspaces(node).map((item) => item.key) : [node.key]));
  // A workspace under two tags gets a key per tag.
  expect(new Set(keys).size).toBe(keys.length);
  const work = tree.find((node): node is TagNode => node.kind === 'tag' && node.tag === 'work');
  expect(work && nodeWorkspaces(work).map((item) => item.workspace.id)).toEqual(['web', 'api', 'db']);
});

test('a search keeps matching titles, and everything under a matching workspace, group or tag', () => {
  expect(shape(buildSidebarTree(sample, options({ query: 'login' })))).toEqual([NONE_WORKSPACE_ID, 'web']);
  const byTitle = buildSidebarTree(sample, options({ query: 'login' }));
  expect(byTitle.flatMap((node) => (node.kind === 'workspace' ? node.conversations.map((item) => item.id) : []))).toEqual(['c4', 'c3']);
  expect(shape(buildSidebarTree(sample, options({ query: 'backend' })))).toEqual([{ group: 'Backend', workspaces: ['api', 'db'] }]);
  expect(shape(buildSidebarTree(sample, options({ query: 'infra' })))).toEqual([{ group: 'Backend', workspaces: ['db'] }]);
  expect(shape(buildSidebarTree(sample, options({ query: 'untag', tagView: true })))).toEqual([{ tag: null, entries: ['solo', 'notes'] }]);
  expect(buildSidebarTree(sample, options({ query: 'nothing here' }))).toEqual([]);
});

test('a builder keeps every node a change does not reach, so only that branch renders again', () => {
  const build = createSidebarTreeBuilder();
  const first = build(sample, options());
  // Same list, same options: the very same tree nodes.
  expect(build(sample, options())).toEqual(first);
  build(sample, options()).forEach((node, index) => expect(node).toBe(first[index]));

  // c3 (in "web") moves on: "web" is new, None and the Backend group stay.
  const moved = { ...sample, conversations: sample.conversations.map((item) => (item.id === 'c3' ? { ...item, lastSequence: 9, updatedAt: 5 } : item)) };
  const second = build(moved, options());
  const byKey = (nodes: TreeNode[], key: string) => nodes.find((node) => node.key === key);
  expect(byKey(second, 'web')).not.toBe(byKey(first, 'web'));
  expect(byKey(second, NONE_WORKSPACE_ID)).toBe(byKey(first, NONE_WORKSPACE_ID));
  expect(byKey(second, 'group:g1')).toBe(byKey(first, 'group:g1'));

  // A status change inside the group renews the workspace and its group, not the group's other workspace.
  const failed = { ...moved, conversations: moved.conversations.map((item) => (item.id === 'c1' ? { ...item, status: 'failed' as const } : item)) };
  const groupOf = (nodes: TreeNode[]) => nodes.find((node): node is GroupNode => node.kind === 'group');
  const group = groupOf(build(failed, options()));
  const oldGroup = groupOf(second);
  expect(group).not.toBe(oldGroup);
  expect(group?.workspaces[0].status).toBe('issue');
  expect(group?.workspaces[1]).toBe(oldGroup?.workspaces[1]);

  // The builder agrees with a fresh build in every view.
  for (const extra of [{}, { tagView: true }, { query: 'login' }, { pins: new Set(['b1:c2']) }]) {
    expect(shape(build(failed, options(extra)))).toEqual(shape(buildSidebarTree(failed, options(extra))));
  }
});
