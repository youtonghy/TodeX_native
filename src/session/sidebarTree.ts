import { groupWorkspaceEntries, groupWorkspaceEntriesByTag, type WorkspaceRecord, type WorkspaceSidebarEntry } from '@todex/protocol/todex';
import {
  NONE_WORKSPACE_ID,
  conversationBadge,
  listedConversation,
  orderedWorkspaces,
  sortConversations,
  type BackendConversations,
  type ConversationItem,
  type WorkspaceItem,
} from './conversations';
import { sameSnippet, type SearchSnippet } from './conversationSearch';

/** A workspace's most urgent conversation status (the desktop's status ring). */
export type WorkspaceStatus = 'working' | 'issue' | 'unread';

const RANK: Record<WorkspaceStatus, number> = { unread: 1, issue: 2, working: 3 };

export type WorkspaceNode = {
  kind: 'workspace';
  /** Unique within the tree: a tagged workspace can sit under several tags. */
  key: string;
  workspace: WorkspaceItem;
  conversations: ConversationItem[];
  status: WorkspaceStatus | null;
  /** What the row reads as instead of the workspace's name: the backend's, for its "None" row in the merged list. */
  label: string | null;
  /** The merged list of several backends marks each workspace with its backend's dot. */
  showBackend: boolean;
  /** While searching: excerpts of the message text that matched, by conversation id (none for a title match). */
  snippets: ReadonlyMap<string, SearchSnippet> | null;
};

export type GroupNode = {
  kind: 'group';
  key: string;
  /** Group id (also the "None" group of the merged list, `NONE_WORKSPACE_ID`). */
  id: string;
  /** Fold-state key, shared by every tag the group is listed under. */
  fold: string;
  name: string;
  workspaces: WorkspaceNode[];
  /** The backends holding the group's workspaces: a group change goes to each. */
  backendIds: string[];
  /** The merged list's "None" group: it has no menu. */
  builtIn: boolean;
};

export type TagNode = {
  kind: 'tag';
  key: string;
  /** Fold-state key. */
  fold: string;
  /** null for the trailing untagged section. */
  tag: string | null;
  entries: (WorkspaceNode | GroupNode)[];
};

export type TreeNode = WorkspaceNode | GroupNode | TagNode;

export type SidebarTreeOptions = {
  pins: ReadonlySet<string>;
  seen: Record<string, number>;
  /** Lowercased and trimmed; '' lists everything. */
  query: string;
  /** Group workspaces by tag instead of by group (a per-device choice). */
  tagView: boolean;
  /** What "None", an unnamed group and the untagged section read as, so a search can match them. */
  labels: { noWorkspace: string; unnamedGroup: string; untagged: string };
  /** Workspaces listed first, as `foldKey(backendId, workspaceId)`. */
  pinnedWorkspaces?: ReadonlySet<string>;
  /** Backends whose workspaces (not their "None" row) are left out unless searching: the merged list's offline ones. */
  hiddenBackends?: ReadonlySet<string>;
  /**
   * While searching: an excerpt of the conversation's message text that
   * holds the query, or null (`ConversationTextIndex.snippet`). Pass a new
   * function when the indexed text changed, so the tree is built again.
   */
  contentMatch?: (item: ConversationItem) => SearchSnippet | null;
};

/** A workspace whose directory is gone on the backend (the desktop greys it out and leaves it out of searches). */
export const workspacePathMissing = (workspace: WorkspaceItem) => workspace.record?.pathMissing === true;

/**
 * The workspaces (not "None") the merged list leaves out for backends that
 * are not connected, by backend: what its "Show N workspaces" counts.
 */
export function hiddenWorkspaceCount(sources: readonly SidebarSource[], hiddenBackends: ReadonlySet<string>): number {
  let count = 0;
  for (const source of sources) {
    if (hiddenBackends.has(source.backendId)) count += source.data.workspaces.filter((workspace) => workspace.id !== NONE_WORKSPACE_ID).length;
  }
  return count;
}

function statusOf(conversations: ConversationItem[], seen: Record<string, number>): WorkspaceStatus | null {
  let best: WorkspaceStatus | null = null;
  for (const item of conversations) {
    const badge = conversationBadge(item, seen);
    if (badge && (!best || RANK[badge] > RANK[best])) best = badge;
  }
  return best;
}

/** Up to three member statuses, shown on a folded group or tag (the desktop's dots). */
export function folderStatuses(workspaces: WorkspaceNode[]): WorkspaceStatus[] {
  return workspaces.flatMap((node) => (node.status ? [node.status] : [])).slice(0, 3);
}

/** The distinct workspaces under a group or tag, groups flattened. */
export function nodeWorkspaces(node: GroupNode | TagNode): WorkspaceNode[] {
  if (node.kind === 'group') return node.workspaces;
  const byId = new Map<string, WorkspaceNode>();
  for (const entry of node.entries.flatMap((item) => (item.kind === 'group' ? item.workspaces : [item]))) {
    if (!byId.has(entry.workspace.id)) byId.set(entry.workspace.id, entry);
  }
  return [...byId.values()];
}

const includes = (text: string, query: string) => text.toLowerCase().includes(query);

const sameItems = <T>(left: readonly T[], right: readonly T[]) =>
  left === right || (left.length === right.length && left.every((item, index) => item === right[index]));

const sameSnippets = (left: WorkspaceNode['snippets'], right: WorkspaceNode['snippets']) =>
  left === right || (left !== null && right !== null && left.size === right.size && [...left].every(([id, snippet]) => sameSnippet(snippet, right.get(id))));

/** Whether `node` shows exactly what `old` (the same key, one build earlier) showed. */
function sameNode<T extends TreeNode>(old: TreeNode, node: T): old is T {
  if (old.key !== node.key) return false;
  if (old.kind === 'workspace' && node.kind === 'workspace') {
    return old.workspace === node.workspace && old.status === node.status && old.label === node.label && old.showBackend === node.showBackend
      && sameItems(old.conversations, node.conversations) && sameSnippets(old.snippets, node.snippets);
  }
  if (old.kind === 'group' && node.kind === 'group') {
    return old.id === node.id && old.fold === node.fold && old.name === node.name && old.builtIn === node.builtIn
      && sameItems(old.backendIds, node.backendIds) && sameItems(old.workspaces, node.workspaces);
  }
  if (old.kind === 'tag' && node.kind === 'tag') return old.fold === node.fold && old.tag === node.tag && sameItems(old.entries, node.entries);
  return false;
}

/** Listed conversations per workspace, in one pass over the list; `previous` keeps the sorted lists whose members did not change. */
type Buckets = Map<string, { members: ConversationItem[]; sorted: ConversationItem[] }>;

function bucketConversations(conversations: ConversationItem[], pins: ReadonlySet<string>, previous: Buckets | null): Buckets {
  const members = new Map<string, ConversationItem[]>();
  for (const item of conversations) {
    if (!listedConversation(item)) continue;
    const list = members.get(item.workspaceId);
    if (list) list.push(item);
    else members.set(item.workspaceId, [item]);
  }
  const buckets: Buckets = new Map();
  for (const [workspaceId, list] of members) {
    const old = previous?.get(workspaceId);
    buckets.set(workspaceId, { members: list, sorted: old && sameItems(old.members, list) ? old.sorted : sortConversations([...list], pins) });
  }
  return buckets;
}

const NO_CONVERSATIONS: ConversationItem[] = [];

/** Fold-state key of a workspace, group or tag section: scoped to its backend, or to `*` in the merged list. */
export const foldKey = (scope: string, id: string) => `${scope}:${id}`;

/** The merged list's fold scope for groups and tag sections, which may span backends. */
const MERGED_SCOPE = '*';

type Share = <T extends TreeNode>(node: T) => T;

/** One backend's list in a merged tree. */
export type SidebarSource = { backendId: string; /** Its "None" row reads as this when several backends are listed. */ name: string; data: BackendConversations };

type Source = SidebarSource & { buckets: Buckets };

const backendOf = (data: BackendConversations) => data.workspaces[0]?.backendId ?? data.conversations[0]?.backendId ?? '';

/**
 * One backend's sidebar tree, as the desktop's unified sidebar builds it:
 * "None" first, then lone workspaces and groups (`groupWorkspaceEntries`), or,
 * in the tag view, one section per tag (`groupWorkspaceEntriesByTag`).
 * A search keeps a workspace whose name or tag matches with all of its
 * conversations, otherwise only the conversations whose title matches; a
 * matching group or tag keeps everything under it.
 */
export function buildSidebarTree(data: BackendConversations, options: SidebarTreeOptions): TreeNode[] {
  const source = { backendId: backendOf(data), name: '', data, buckets: bucketConversations(data.conversations, options.pins, null) };
  return build([source], false, options, (node) => node);
}

/** Every backend's workspaces in one tree (the desktop's sidebar over all its backends). */
export function buildMergedSidebarTree(sources: SidebarSource[], options: SidebarTreeOptions): TreeNode[] {
  return build(sources.map((source) => ({ ...source, buckets: bucketConversations(source.data.conversations, options.pins, null) })), true, options, (node) => node);
}

type BucketCache = { conversations: ConversationItem[]; pins: ReadonlySet<string>; value: Buckets };

function cachedBuckets(cache: BucketCache | undefined, conversations: ConversationItem[], pins: ReadonlySet<string>): BucketCache {
  if (cache && cache.conversations === conversations && cache.pins === pins) return cache;
  const reusable = cache && cache.pins === pins ? cache.value : null;
  return { conversations, pins, value: bucketConversations(conversations, pins, reusable) };
}

/** Keeps every node that shows the same as in the previous build (see `createSidebarTreeBuilder`). */
function sharing(): { share: Share; done: () => void } {
  let previous = new Map<string, TreeNode>();
  let next = new Map<string, TreeNode>();
  return {
    share: (node) => {
      const old = previous.get(node.key);
      const kept = old && sameNode(old, node) ? old : node;
      next.set(node.key, kept);
      return kept;
    },
    done: () => {
      previous = next;
      next = new Map();
    },
  };
}

/**
 * `buildSidebarTree` for one list on screen: every node that shows the same
 * as in the previous build is that node itself, and a workspace whose
 * conversations did not change is not sorted again, so a change to one
 * conversation renders only the branches above it.
 */
export function createSidebarTreeBuilder(): (data: BackendConversations, options: SidebarTreeOptions) => TreeNode[] {
  const { share, done } = sharing();
  let buckets: BucketCache | undefined;
  return (data, options) => {
    buckets = cachedBuckets(buckets, data.conversations, options.pins);
    const tree = build([{ backendId: backendOf(data), name: '', data, buckets: buckets.value }], false, options, share);
    done();
    return tree;
  };
}

/** `buildMergedSidebarTree` with the same node and sort reuse as `createSidebarTreeBuilder`, per backend. */
export function createMergedSidebarTreeBuilder(): (sources: SidebarSource[], options: SidebarTreeOptions) => TreeNode[] {
  const { share, done } = sharing();
  let buckets = new Map<string, BucketCache>();
  return (sources, options) => {
    const next = new Map<string, BucketCache>();
    const withBuckets = sources.map((source) => {
      const cache = cachedBuckets(buckets.get(source.backendId), source.data.conversations, options.pins);
      next.set(source.backendId, cache);
      return { ...source, buckets: cache.value };
    });
    buckets = next;
    const tree = build(withBuckets, true, options, share);
    done();
    return tree;
  };
}

/** The desktop sidebar's workspace order across backends: manual order, then creation, then id. */
const byOrder = (a: WorkspaceRecord, b: WorkspaceRecord) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.createdAt - b.createdAt || a.id.localeCompare(b.id);

function build(sources: Source[], merged: boolean, options: SidebarTreeOptions, share: Share): TreeNode[] {
  const { seen, query, tagView, labels, pinnedWorkspaces, hiddenBackends, contentMatch } = options;
  // Several backends in one tree: every workspace shows its backend's dot, and "None" is one row per backend.
  const several = merged && sources.length > 1;
  const nodes = new Map<string, WorkspaceNode>();
  const records: WorkspaceRecord[] = [];
  const nones: { node: WorkspaceNode; name: string }[] = [];
  for (const source of sources) {
    for (const workspace of orderedWorkspaces(source.data)) {
      const conversations = source.buckets.get(workspace.id)?.sorted ?? NO_CONVERSATIONS;
      // Workspace ids are unique per backend only.
      const id = merged ? foldKey(source.backendId, workspace.id) : workspace.id;
      const none = workspace.id === NONE_WORKSPACE_ID;
      const node: WorkspaceNode = {
        kind: 'workspace', key: id, workspace, conversations, status: statusOf(conversations, seen), label: null, showBackend: several, snippets: null,
      };
      if (none) nones.push({ node, name: source.name });
      // Searching lists every backend's workspaces (as the desktop's search does).
      else if (!query && hiddenBackends?.has(source.backendId)) continue;
      else nodes.set(id, node);
      if (!none && workspace.record) records.push(merged ? { ...workspace.record, id } : workspace.record);
    }
  }
  if (merged) records.sort(byOrder);
  // Pinned workspaces lead, in their order (the desktop's `sortedWorkspaces`); groups follow their first member.
  if (pinnedWorkspaces?.size) {
    const pinned = (record: WorkspaceRecord) => {
      const node = nodes.get(record.id);
      return node ? pinnedWorkspaces.has(foldKey(node.workspace.backendId, node.workspace.id)) : false;
    };
    records.sort((a, b) => Number(pinned(b)) - Number(pinned(a)));
  }
  // A single backend's groups and tags fold per backend, as before the merged list.
  const foldScope = merged ? MERGED_SCOPE : sources[0]?.backendId ?? '';

  // Message text matches too (the desktop's search over the preview and the
  // messages it holds); private conversations never match by their text.
  const textMatch = (item: ConversationItem) => (contentMatch && !item.ephemeral ? contentMatch(item) : null);

  const filterNode = (node: WorkspaceNode, scoped: WorkspaceNode, names: string[], tags: string[], keepAll: boolean): WorkspaceNode | null => {
    if (!query) return share(scoped);
    if (workspacePathMissing(node.workspace)) return null;
    const titleHits: ConversationItem[] = [];
    const textHits: ConversationItem[] = [];
    const snippets = new Map<string, SearchSnippet>();
    for (const item of node.conversations) {
      if (includes(item.title ?? '', query)) {
        titleHits.push(item);
        continue;
      }
      const snippet = textMatch(item);
      if (!snippet) continue;
      textHits.push(item);
      snippets.set(item.id, snippet);
    }
    const found = snippets.size ? snippets : null;
    // A matching workspace, group or tag keeps every conversation, in its order.
    if (keepAll || names.some((name) => includes(name, query)) || tags.some((tag) => includes(tag, query))) return share({ ...scoped, snippets: found });
    // Title matches first, then message matches (the desktop's ranking), each in the list's order.
    const conversations = [...titleHits, ...textHits];
    return conversations.length ? share({ ...scoped, conversations, status: statusOf(conversations, seen), snippets: found }) : null;
  };

  const workspaceNode = (record: WorkspaceRecord, scope: string, keepAll: boolean): WorkspaceNode | null => {
    const node = nodes.get(record.id);
    if (!node) return null;
    const scoped = scope ? { ...node, key: `${scope}/${node.key}` } : node;
    return filterNode(node, scoped, [node.workspace.name], [...(record.tags ?? []), ...(record.groupTags ?? [])], keepAll);
  };

  const backendsOf = (members: readonly WorkspaceRecord[]) => [...new Set(members.flatMap((record) => {
    const node = nodes.get(record.id);
    return node ? [node.workspace.backendId] : [];
  }))];

  const entryNode = (entry: WorkspaceSidebarEntry, scope: string, keepAll: boolean): WorkspaceNode | GroupNode | null => {
    if (entry.kind === 'workspace') return workspaceNode(entry.workspace, scope, keepAll);
    const keep = keepAll || (Boolean(query) && includes(entry.name || labels.unnamedGroup, query));
    const members = entry.workspaces.flatMap((record) => {
      const node = workspaceNode(record, scope, keep);
      return node ? [node] : [];
    });
    if (!members.length) return null;
    const key = `${scope ? `${scope}/` : ''}group:${entry.id}`;
    return share<GroupNode>({
      kind: 'group', key, id: entry.id, fold: foldKey(foldScope, entry.id), name: entry.name, workspaces: members, backendIds: backendsOf(entry.workspaces), builtIn: false,
    });
  };

  const head: TreeNode[] = [];
  if (nones.length > 1) {
    // The desktop's built-in "None" group: one row per backend, named by it.
    const keep = Boolean(query) && includes(labels.noWorkspace, query);
    const members = nones.flatMap(({ node, name }) => {
      const named = { ...node, label: name };
      const kept = filterNode(named, named, [name], [], keep);
      return kept ? [kept] : [];
    });
    if (members.length) {
      head.push(share<GroupNode>({
        kind: 'group', key: `group:${NONE_WORKSPACE_ID}`, id: NONE_WORKSPACE_ID, fold: foldKey(foldScope, NONE_WORKSPACE_ID), name: labels.noWorkspace,
        workspaces: members, backendIds: members.map((node) => node.workspace.backendId), builtIn: true,
      }));
    }
  } else if (nones[0]) {
    const { node } = nones[0];
    const kept = filterNode(node, node, [labels.noWorkspace], [], false);
    if (kept) head.push(kept);
  }
  const entries = groupWorkspaceEntries(records);

  if (!tagView) {
    return [...head, ...entries.flatMap((entry) => {
      const node = entryNode(entry, '', false);
      return node ? [node] : [];
    })];
  }
  return [...head, ...groupWorkspaceEntriesByTag(entries).flatMap((section): TagNode[] => {
    const key = `tag:${section.key}`;
    const keep = Boolean(query) && includes(section.tag ?? labels.untagged, query);
    const children = section.entries.flatMap((entry) => {
      const node = entryNode(entry, key, keep);
      return node ? [node] : [];
    });
    return children.length ? [share<TagNode>({ kind: 'tag', key, fold: foldKey(foldScope, key), tag: section.tag, entries: children })] : [];
  })];
}
