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
};

export type GroupNode = {
  kind: 'group';
  key: string;
  /** Fold-state id (one per group, shared by every tag it is listed under). */
  id: string;
  name: string;
  workspaces: WorkspaceNode[];
};

export type TagNode = {
  kind: 'tag';
  key: string;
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
};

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

/** Whether `node` shows exactly what `old` (the same key, one build earlier) showed. */
function sameNode<T extends TreeNode>(old: TreeNode, node: T): old is T {
  if (old.key !== node.key) return false;
  if (old.kind === 'workspace' && node.kind === 'workspace') {
    return old.workspace === node.workspace && old.status === node.status && sameItems(old.conversations, node.conversations);
  }
  if (old.kind === 'group' && node.kind === 'group') return old.id === node.id && old.name === node.name && sameItems(old.workspaces, node.workspaces);
  if (old.kind === 'tag' && node.kind === 'tag') return old.tag === node.tag && sameItems(old.entries, node.entries);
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

type Share = <T extends TreeNode>(node: T) => T;

/**
 * One backend's sidebar tree, as the desktop's unified sidebar builds it:
 * "None" first, then lone workspaces and groups (`groupWorkspaceEntries`), or,
 * in the tag view, one section per tag (`groupWorkspaceEntriesByTag`).
 * A search keeps a workspace whose name or tag matches with all of its
 * conversations, otherwise only the conversations whose title matches; a
 * matching group or tag keeps everything under it.
 */
export function buildSidebarTree(data: BackendConversations, options: SidebarTreeOptions): TreeNode[] {
  return build(data, options, bucketConversations(data.conversations, options.pins, null), (node) => node);
}

/**
 * `buildSidebarTree` for one list on screen: every node that shows the same
 * as in the previous build is that node itself, and a workspace whose
 * conversations did not change is not sorted again, so a change to one
 * conversation renders only the branches above it.
 */
export function createSidebarTreeBuilder(): (data: BackendConversations, options: SidebarTreeOptions) => TreeNode[] {
  let previous = new Map<string, TreeNode>();
  let buckets: { conversations: ConversationItem[]; pins: ReadonlySet<string>; value: Buckets } | null = null;
  return (data, options) => {
    if (!buckets || buckets.conversations !== data.conversations || buckets.pins !== options.pins) {
      const reusable = buckets && buckets.pins === options.pins ? buckets.value : null;
      buckets = { conversations: data.conversations, pins: options.pins, value: bucketConversations(data.conversations, options.pins, reusable) };
    }
    const next = new Map<string, TreeNode>();
    const tree = build(data, options, buckets.value, (node) => {
      const old = previous.get(node.key);
      const kept = old && sameNode(old, node) ? old : node;
      next.set(node.key, kept);
      return kept;
    });
    previous = next;
    return tree;
  };
}

function build(data: BackendConversations, options: SidebarTreeOptions, buckets: Buckets, share: Share): TreeNode[] {
  const { seen, query, tagView, labels } = options;
  const workspaces = orderedWorkspaces(data);
  const nodes = new Map<string, WorkspaceNode>();
  for (const workspace of workspaces) {
    const conversations = buckets.get(workspace.id)?.sorted ?? NO_CONVERSATIONS;
    nodes.set(workspace.id, { kind: 'workspace', key: workspace.id, workspace, conversations, status: statusOf(conversations, seen) });
  }
  const records = workspaces.flatMap((workspace) => (workspace.record ? [workspace.record] : []));
  const none = nodes.get(NONE_WORKSPACE_ID);

  const workspaceNode = (record: WorkspaceRecord, scope: string, keepAll: boolean): WorkspaceNode | null => {
    const node = nodes.get(record.id);
    if (!node) return null;
    const scoped = scope ? { ...node, key: `${scope}/${node.key}` } : node;
    if (!query || keepAll) return share(scoped);
    const name = node.workspace.id === NONE_WORKSPACE_ID ? labels.noWorkspace : node.workspace.name;
    const tags = [...(record.tags ?? []), ...(record.groupTags ?? [])];
    if (includes(name, query) || tags.some((tag) => includes(tag, query))) return share(scoped);
    const conversations = node.conversations.filter((item) => includes(item.title ?? '', query));
    return conversations.length ? share({ ...scoped, conversations, status: statusOf(conversations, seen) }) : null;
  };

  const entryNode = (entry: WorkspaceSidebarEntry, scope: string, keepAll: boolean): WorkspaceNode | GroupNode | null => {
    if (entry.kind === 'workspace') return workspaceNode(entry.workspace, scope, keepAll);
    const keep = keepAll || (Boolean(query) && includes(entry.name || labels.unnamedGroup, query));
    const members = entry.workspaces.flatMap((record) => {
      const node = workspaceNode(record, scope, keep);
      return node ? [node] : [];
    });
    if (!members.length) return null;
    const key = `${scope ? `${scope}/` : ''}group:${entry.id}`;
    return share<GroupNode>({ kind: 'group', key, id: entry.id, name: entry.name, workspaces: members });
  };

  const noneNode = none ? (() => {
    if (!query) return share(none);
    if (includes(labels.noWorkspace, query)) return share(none);
    const conversations = none.conversations.filter((item) => includes(item.title ?? '', query));
    return conversations.length ? share({ ...none, conversations, status: statusOf(conversations, seen) }) : null;
  })() : null;
  const head: TreeNode[] = noneNode ? [noneNode] : [];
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
    return children.length ? [share<TagNode>({ kind: 'tag', key, tag: section.tag, entries: children })] : [];
  })];
}
