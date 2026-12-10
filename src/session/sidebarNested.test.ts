import type { AgentCallSession } from '@todex/protocol/agentCalling';
import type { ConversationManifest } from '@todex/protocol/v2';
import { homeSummary } from './homeSummary';
import type { ConversationItem } from './conversations';
import { agentCallChildrenByParent, nestSideChats, sidebarAgentCalls, visibleSideChats } from './sidebarNested';

const manifest = (id: string, extra: Partial<ConversationManifest> = {}): ConversationManifest => ({
  schemaVersion: 3,
  id,
  ownerId: 'o1',
  workspace: '/w',
  provider: 'codex',
  status: 'idle',
  lastSequence: 1,
  createdAt: '2026-12-09T00:00:00Z',
  updatedAt: '2026-12-09T00:00:00Z',
  ...extra,
});

const item = (id: string, extraManifest: Partial<ConversationManifest> = {}, status: ConversationItem['status'] = 'idle'): ConversationItem => ({
  backendId: 'b1',
  id,
  workspaceId: 'w1',
  title: `Title ${id}`,
  provider: 'codex',
  status,
  lastSequence: 1,
  createdAt: 1000,
  updatedAt: 1000,
  legacyPlaintext: false,
  ephemeral: false,
  manifest: manifest(id, extraManifest),
});

test('sidebarAgentCalls merges listed children and live calls, showing active always and finished when selected', () => {
  const children = [
    manifest('c-done-1', { parentConversationId: 'p1', updatedAt: '2026-12-09T01:00:00Z', status: 'idle' }),
    manifest('c-run', { parentConversationId: 'p1', updatedAt: '2026-12-09T02:00:00Z', status: 'running', agentPreset: { id: 'p', name: 'Researcher' } }),
    manifest('c-done-2', { parentConversationId: 'p1', updatedAt: '2026-12-09T03:00:00Z', status: 'idle' }),
    manifest('c-done-3', { parentConversationId: 'p1', updatedAt: '2026-12-09T04:00:00Z', status: 'idle' }),
  ];
  const live: AgentCallSession[] = [{
    childConversationId: 'c-done-2',
    agent: 'claude-code',
    status: 'completed',
    updatedSequence: 5,
    turns: [{ childTurnId: 't1', text: 'Check', status: 'completed', startedAt: '2026-12-09T03:00:00Z' }],
  }];

  // Unselected parent only reveals active calls.
  const unselected = sidebarAgentCalls({ children, live, selected: false });
  expect(unselected.items.map((entry) => entry.childConversationId)).toEqual(['c-run']);
  expect(unselected.hidden).toBe(0);

  // Selected parent sorts active first then newest, limiting to 3 with hidden count.
  const selected = sidebarAgentCalls({ children, live, selected: true });
  expect(selected.items.map((entry) => entry.childConversationId)).toEqual(['c-run', 'c-done-3', 'c-done-2']);
  expect(selected.hidden).toBe(1);

  const grouped = agentCallChildrenByParent([manifest('p1'), ...children]);
  expect(grouped.get('p1')?.map((c) => c.id)).toEqual(['c-done-1', 'c-run', 'c-done-2', 'c-done-3']);
});

test('nestSideChats nests one level deep and visibleSideChats keeps active or selected children', () => {
  const list = [{ id: 'p1', active: false }, { id: 's1', active: false }, { id: 's2', active: true }, { id: 's3', active: false }, { id: 's4', active: false }, { id: 's5', active: false }];
  const { top, childrenOf } = nestSideChats(list, {
    s1: { sourceConversationId: 'p1' },
    s2: { sourceConversationId: 'p1' },
    s3: { sourceConversationId: 'p1' },
    s4: { sourceConversationId: 'p1' },
    // Follows a side chat (two levels deep): stays at top level instead of nesting deeper.
    s5: { sourceConversationId: 's1' },
  });
  expect(top.map((x) => x.id)).toEqual(['p1', 's5']);
  expect(childrenOf.get('p1')?.map((x) => x.id)).toEqual(['s1', 's2', 's3', 's4']);

  const unselected = visibleSideChats({
    children: childrenOf.get('p1') ?? [],
    parentSelected: false,
    selectedId: 's4',
    isActive: (x) => x.active,
  });
  expect(unselected.items.map((x) => x.id)).toEqual(['s2', 's4']);

  const expanded = visibleSideChats({
    children: childrenOf.get('p1') ?? [],
    parentSelected: true,
    selectedId: 's4',
    isActive: (x) => x.active,
  });
  // Limit 3 + selected past limit appended so selection stays visible.
  expect(expanded.items.map((x) => x.id)).toEqual(['s2', 's1', 's3', 's4']);
});

test('child conversations with parentConversationId do not leak into Home summary', () => {
  const parent = item('p1', { status: 'idle' }, 'idle');
  const runningChild = item('c1', { parentConversationId: 'p1', status: 'waitingPermission' }, 'waiting_permission');
  const summary = homeSummary({
    conversations: [parent, runningChild],
    seen: {},
    usage: {},
    now: Date.now(),
  });
  expect(summary.running).toEqual([]);
  expect(summary.waiting).toEqual([]);
});
