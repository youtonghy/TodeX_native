import { groupWorkspaceEntries, groupWorkspaceEntriesByTag, type WorkspaceRecord, type WorkspaceSidebarEntry } from '@todex/protocol/todex';
import {
  NONE_WORKSPACE_ID,
  conversationBadge,
  orderedWorkspaces,
  workspaceConversations,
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

/**
 * One backend's sidebar tree, as the desktop's unified sidebar builds it:
 * "None" first, then lone workspaces and groups (`groupWorkspaceEntries`), or,
 * in the tag view, one section per tag (`groupWorkspaceEntriesByTag`).
 * A search keeps a workspace whose name or tag matches with all of its
 * conversations, otherwise only the conversations whose title matches; a
 * matching group or tag keeps everything under it.
 */
export function buildSidebarTree(data: BackendConversations, options: SidebarTreeOptions): TreeNode[] {
  const { pins, seen, query, tagView, labels } = options;
  const workspaces = orderedWorkspaces(data);
  const nodes = new Map<string, WorkspaceNode>();
  for (const workspace of workspaces) {
    const conversations = workspaceConversations(data, workspace.id, pins);
    nodes.set(workspace.id, { kind: 'workspace', key: workspace.id, workspace, conversations, status: statusOf(conversations, seen) });
  }
  const records = workspaces.flatMap((workspace) => (workspace.record ? [workspace.record] : []));
  const none = nodes.get(NONE_WORKSPACE_ID);

  const workspaceNode = (record: WorkspaceRecord, scope: string, keepAll: boolean): WorkspaceNode | null => {
    const node = nodes.get(record.id);
    if (!node) return null;
    const scoped = scope ? { ...node, key: `${scope}/${node.key}` } : node;
    if (!query || keepAll) return scoped;
    const name = node.workspace.id === NONE_WORKSPACE_ID ? labels.noWorkspace : node.workspace.name;
    const tags = [...(record.tags ?? []), ...(record.groupTags ?? [])];
    if (includes(name, query) || tags.some((tag) => includes(tag, query))) return scoped;
    const conversations = node.conversations.filter((item) => includes(item.title ?? '', query));
    return conversations.length ? { ...scoped, conversations, status: statusOf(conversations, seen) } : null;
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
    return { kind: 'group', key, id: entry.id, name: entry.name, workspaces: members };
  };

  const noneNode = none ? (() => {
    if (!query) return none;
    if (includes(labels.noWorkspace, query)) return none;
    const conversations = none.conversations.filter((item) => includes(item.title ?? '', query));
    return conversations.length ? { ...none, conversations, status: statusOf(conversations, seen) } : null;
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
    return children.length ? [{ kind: 'tag', key, tag: section.tag, entries: children }] : [];
  })];
}
