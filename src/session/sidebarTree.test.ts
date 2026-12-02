import type { ConversationManifest } from '@todex/protocol/v2';
import type { WorkspaceRecord } from '@todex/protocol/todex';
import { NONE_WORKSPACE_ID, type BackendConversations, type ConversationItem, type ConversationStatus, type WorkspaceItem } from './conversations';
import { searchSnippet, type SearchSnippet } from './conversationSearch';
import { buildMergedSidebarTree, buildSidebarTree, createMergedSidebarTreeBuilder, createSidebarTreeBuilder, folderStatuses, hiddenWorkspaceCount, nodeWorkspaces, type GroupNode, type SidebarTreeOptions, type TagNode, type TreeNode } from './sidebarTree';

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

// A second backend: its own None, a workspace named like one on b1, and a share of b1's "Backend" group (the desktop groups across backends).
const onB2 = (value: BackendConversations): BackendConversations => ({
  ...value,
  workspaces: value.workspaces.map((item) => ({ ...item, backendId: 'b2' })),
  conversations: value.conversations.map((item) => ({ ...item, backendId: 'b2' })),
});
const second = onB2(data([
  record('web', { sortOrder: 1, createdAt: 5 }),
  record('cache', { sortOrder: 2, createdAt: 5, groupId: 'g1', groupName: 'Backend' }),
  record('docs', { sortOrder: 6 }),
], [
  conversation('d1', 'web', 'running'),
  conversation('d2', NONE_WORKSPACE_ID, 'idle', 'b2 scratch'),
]));
const sources = [{ backendId: 'b1', name: 'Laptop', data: sample }, { backendId: 'b2', name: 'Server', data: second }];

const mergedShape = (nodes: TreeNode[]): unknown[] => nodes.map((node) => (node.kind === 'workspace'
  ? `${node.label ?? node.workspace.id}@${node.workspace.backendId}`
  : node.kind === 'group'
    ? { group: node.name, workspaces: mergedShape(node.workspaces) }
    : { tag: node.tag, entries: mergedShape(node.entries) }));

test('the merged tree orders every backend\'s workspaces together, with one None row per backend in a group', () => {
  const tree = buildMergedSidebarTree(sources, options());
  expect(mergedShape(tree)).toEqual([
    { group: 'No workspace', workspaces: ['Laptop@b1', 'Server@b2'] },
    'web@b1',
    'web@b2',
    { group: 'Backend', workspaces: ['api@b1', 'cache@b2', 'db@b1'] },
    'solo@b1',
    'notes@b1',
    'docs@b2',
  ]);
  const flat = tree.flatMap((node) => (node.kind === 'workspace' ? [node] : nodeWorkspaces(node)));
  // Same-named workspaces stay apart, each with its backend's dot.
  expect(new Set(flat.map((node) => node.key)).size).toBe(flat.length);
  expect(flat.every((node) => node.showBackend)).toBe(true);
  const none = tree[0];
  expect(none.kind === 'group' && { builtIn: none.builtIn, backendIds: none.backendIds }).toEqual({ builtIn: true, backendIds: ['b1', 'b2'] });
  const backend = tree.find((node): node is GroupNode => node.kind === 'group' && node.id === 'g1');
  // A group change goes to every backend holding it; its fold is the merged list's own.
  expect(backend && { backendIds: backend.backendIds, fold: backend.fold }).toEqual({ backendIds: ['b1', 'b2'], fold: '*:g1' });
});

test('a merged tree of one backend reads as that backend\'s own tree, without dots', () => {
  const tree = buildMergedSidebarTree([sources[0]], options());
  expect(shape(tree)).toEqual(shape(buildSidebarTree(sample, options())));
  expect(tree.flatMap((node) => (node.kind === 'workspace' ? [node] : nodeWorkspaces(node))).some((node) => node.showBackend)).toBe(false);
});

test('a merged search matches titles and backend names across backends, and the tag view folds per section', () => {
  expect(mergedShape(buildMergedSidebarTree(sources, options({ query: 'scratch' })))).toEqual([{ group: 'No workspace', workspaces: ['Laptop@b1', 'Server@b2'] }]);
  expect(mergedShape(buildMergedSidebarTree(sources, options({ query: 'server' })))).toEqual([{ group: 'No workspace', workspaces: ['Server@b2'] }]);
  const tagged = buildMergedSidebarTree(sources, options({ tagView: true }));
  const untagged = tagged.find((node): node is TagNode => node.kind === 'tag' && node.tag === null);
  expect(untagged && untagged.fold).toBe(`*:${untagged?.key}`);
  expect(untagged && mergedShape(untagged.entries)).toContain('docs@b2');
});

test('the merged builder keeps the nodes of a backend a change does not reach', () => {
  const build = createMergedSidebarTreeBuilder();
  const first = build(sources, options());
  // d1 (in b2's "web") moves on.
  const moved = { ...second, conversations: second.conversations.map((item) => (item.id === 'd1' ? { ...item, updatedAt: 9 } : item)) };
  const next = build([sources[0], { ...sources[1], data: moved }], options());
  const byKey = (nodes: TreeNode[], key: string) => nodes.find((node) => node.key === key);
  expect(byKey(next, 'b1:web')).toBe(byKey(first, 'b1:web'));
  expect(byKey(next, 'b2:web')).not.toBe(byKey(first, 'b2:web'));
  expect(byKey(next, 'b1:notes')).toBe(byKey(first, 'b1:notes'));
  for (const extra of [{}, { tagView: true }, { query: 'login' }]) {
    expect(mergedShape(build(sources, options(extra)))).toEqual(mergedShape(buildMergedSidebarTree(sources, options(extra))));
  }
});

test('pinned workspaces lead, a group following its first pinned member (the desktop sorts before grouping)', () => {
  expect(shape(buildSidebarTree(sample, options({ pinnedWorkspaces: new Set(['b1:notes', 'b1:db']) })))).toEqual([
    NONE_WORKSPACE_ID,
    { group: 'Backend', workspaces: ['db', 'api'] },
    'notes',
    'web',
    'solo',
  ]);
});

test('a workspace whose directory is missing stays listed but is left out of searches', () => {
  const missing = data([record('gone', { pathMissing: true }), record('here')], [
    conversation('c1', 'gone', 'idle', 'login fix'),
    conversation('c2', 'here', 'idle', 'login page'),
  ]);
  expect(shape(buildSidebarTree(missing, options()))).toEqual([NONE_WORKSPACE_ID, 'gone', 'here']);
  expect(shape(buildSidebarTree(missing, options({ query: 'login' })))).toEqual(['here']);
  expect(shape(buildSidebarTree(missing, options({ query: 'gone' })))).toEqual([]);
});

test('the merged list hides offline backends\' workspaces, not their None row, until a search', () => {
  const hidden = new Set(['b2']);
  expect(hiddenWorkspaceCount(sources, hidden)).toBe(3);
  expect(mergedShape(buildMergedSidebarTree(sources, options({ hiddenBackends: hidden })))).toEqual([
    { group: 'No workspace', workspaces: ['Laptop@b1', 'Server@b2'] },
    'web@b1',
    { group: 'Backend', workspaces: ['api@b1', 'db@b1'] },
    'solo@b1',
    'notes@b1',
  ]);
  const searched = mergedShape(buildMergedSidebarTree(sources, options({ hiddenBackends: hidden, query: 'docs' })));
  expect(searched).toEqual(['docs@b2']);
});

describe('searching message text', () => {
  const texts: Record<string, string> = { c1: 'we fixed the login redirect', c2: 'database login timeout', c5: 'private login notes' };
  const contentMatch = (query: string) => (item: ConversationItem): SearchSnippet | null => {
    const text = texts[item.id];
    return text ? searchSnippet(text, query) : null;
  };
  const withPrivate = data([record('web', { sortOrder: 1 }), record('api', { sortOrder: 2 })], [
    conversation('c1', 'web', 'idle', 'Redirects'),
    conversation('c3', 'web', 'idle', 'Fix the login page'),
    conversation('c5', 'web', 'idle', 'Secret'),
    conversation('c2', 'api', 'idle', 'DB'),
  ].map((item) => (item.id === 'c5' ? { ...item, ephemeral: true } : item)));

  test('matches the indexed message text, title matches first, with a snippet for text matches only', () => {
    const tree = buildSidebarTree(withPrivate, options({ query: 'login', contentMatch: contentMatch('login') }));
    const web = tree.find((node) => node.kind === 'workspace' && node.workspace.id === 'web');
    expect(web?.kind).toBe('workspace');
    if (web?.kind !== 'workspace') return;
    // The private conversation never matches by its text.
    expect(web.conversations.map((item) => item.id)).toEqual(['c3', 'c1']);
    expect(web.snippets?.get('c3')).toBeUndefined();
    const snippet = web.snippets?.get('c1');
    expect(snippet && snippet.text.slice(snippet.start, snippet.start + snippet.length)).toBe('login');
    expect(shape(tree)).toEqual(['web', 'api']);
  });

  test('a matching workspace keeps all of its conversations, with snippets for the text matches', () => {
    const tree = buildSidebarTree(withPrivate, options({ query: 'api', contentMatch: (item) => (item.id === 'c2' ? searchSnippet('the api answered', 'api') : null) }));
    expect(tree).toHaveLength(1);
    const api = tree[0];
    expect(api?.kind === 'workspace' && api.snippets?.get('c2')?.text).toBe('the api answered');
  });

  test('without a query no snippets are computed', () => {
    const match = jest.fn(contentMatch(''));
    const tree = buildSidebarTree(withPrivate, options({ contentMatch: match }));
    expect(match).not.toHaveBeenCalled();
    expect(tree.every((node) => node.kind !== 'workspace' || node.snippets === null)).toBe(true);
  });

  test('the builder keeps a node whose snippets read the same, and replaces one whose snippet changed', () => {
    const build = createSidebarTreeBuilder();
    const first = build(withPrivate, options({ query: 'login', contentMatch: contentMatch('login') }));
    const again = build(withPrivate, options({ query: 'login', contentMatch: contentMatch('login') }));
    expect(again[0]).toBe(first[0]);
    texts.c1 = 'the login now works';
    const changed = build(withPrivate, options({ query: 'login', contentMatch: contentMatch('login') }));
    expect(changed[0]).not.toBe(first[0]);
    expect(changed[1]).toBe(first[1]);
  });
});
