import type { AgentCallSession, AgentCallStatus } from '@todex/protocol/agentCalling';
import type { ConversationManifest } from '@todex/protocol/v2';

/** Agent call and side chat rows shown under one conversation before folding into a "more" button. */
export const SIDEBAR_AGENT_CALL_LIMIT = 3;

export type SidebarAgentCall = {
  childConversationId: string;
  agent: string;
  presetId?: string;
  presetName?: string;
  status: AgentCallStatus;
  active: boolean;
};

function isActiveStatus(status: AgentCallStatus): boolean {
  return status === 'running' || status === 'waiting_permission';
}

function manifestStatus(status: string): AgentCallStatus {
  if (status === 'running') return 'running';
  if (status === 'waitingPermission') return 'waiting_permission';
  return status === 'failed' ? 'failed' : 'completed';
}

/**
 * Agents a parent conversation called (ported from desktop's `sidebarAgentCalls`):
 * active calls always show; finished ones show while the parent is selected (or expanded).
 * Sorted active-first then newest.
 */
export function sidebarAgentCalls(input: {
  live?: readonly AgentCallSession[];
  children?: readonly ConversationManifest[];
  selected: boolean;
  limit?: number;
}): { items: SidebarAgentCall[]; hidden: number } {
  const calls = new Map<string, SidebarAgentCall & { order: number }>();
  for (const child of input.children ?? []) {
    const status = manifestStatus(child.status);
    calls.set(child.id, {
      childConversationId: child.id,
      agent: child.provider,
      ...(child.agentPreset ? { presetId: child.agentPreset.id, presetName: child.agentPreset.name } : {}),
      status,
      active: isActiveStatus(status),
      order: Date.parse(child.updatedAt) || 0,
    });
  }
  for (const call of input.live ?? []) {
    const listed = calls.get(call.childConversationId);
    calls.set(call.childConversationId, {
      childConversationId: call.childConversationId,
      agent: call.agent || listed?.agent || '',
      ...(call.presetId ?? listed?.presetId ? { presetId: call.presetId ?? listed?.presetId } : {}),
      ...(call.presetName ?? listed?.presetName ? { presetName: call.presetName ?? listed?.presetName } : {}),
      status: call.status,
      active: isActiveStatus(call.status),
      order: Math.max(listed?.order ?? 0, Date.parse(call.turns[call.turns.length - 1]?.startedAt ?? '') || 0),
    });
  }
  const visible = [...calls.values()]
    .filter((call) => call.active || input.selected)
    .sort((left, right) => Number(right.active) - Number(left.active) || right.order - left.order);
  const limit = input.limit ?? SIDEBAR_AGENT_CALL_LIMIT;
  return {
    items: visible.slice(0, limit).map(({ order: _order, ...call }) => call),
    hidden: Math.max(0, visible.length - limit),
  };
}

/** Child conversations grouped by their `parentConversationId`. */
export function agentCallChildrenByParent(manifests: readonly ConversationManifest[]): Map<string, ConversationManifest[]> {
  const byParent = new Map<string, ConversationManifest[]>();
  for (const manifest of manifests) {
    if (!manifest.parentConversationId) continue;
    const list = byParent.get(manifest.parentConversationId);
    if (list) list.push(manifest);
    else byParent.set(manifest.parentConversationId, [manifest]);
  }
  return byParent;
}

/**
 * Nests side chats one level deep under the conversation they follow live
 * (`sourceConversationId`, ported from desktop's `nestSideChats`).
 */
export function nestSideChats<T extends { id: string }>(
  conversations: readonly T[],
  links: Readonly<Record<string, { sourceConversationId: string }>>,
): { top: T[]; childrenOf: Map<string, T[]> } {
  const listed = new Set(conversations.map((conversation) => conversation.id));
  const sourceOf = (id: string) => {
    const source = links[id]?.sourceConversationId;
    return source && source !== id && listed.has(source) ? source : undefined;
  };
  const top: T[] = [];
  const childrenOf = new Map<string, T[]>();
  for (const conversation of conversations) {
    const source = sourceOf(conversation.id);
    if (!source || sourceOf(source)) {
      top.push(conversation);
      continue;
    }
    const list = childrenOf.get(source);
    if (list) list.push(conversation);
    else childrenOf.set(source, [conversation]);
  }
  return { top, childrenOf };
}

/** Side chats shown under a parent: active always, finished when parent or child is selected. */
export function visibleSideChats<T extends { id: string }>(input: {
  children: readonly T[];
  parentSelected: boolean;
  selectedId?: string;
  isActive: (conversation: T) => boolean;
  limit?: number;
}): { items: T[]; hidden: number } {
  const visible = input.children
    .map((conversation) => ({ conversation, active: input.isActive(conversation) }))
    .filter(({ conversation, active }) => active || input.parentSelected || conversation.id === input.selectedId)
    .sort((left, right) => Number(right.active) - Number(left.active))
    .map(({ conversation }) => conversation);
  const limit = input.limit ?? SIDEBAR_AGENT_CALL_LIMIT;
  const items = visible.slice(0, limit);
  const selected = visible.slice(limit).find((conversation) => conversation.id === input.selectedId);
  if (selected) items.push(selected);
  return { items, hidden: Math.max(0, visible.length - items.length) };
}
