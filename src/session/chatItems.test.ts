import { applyConversationRuntimeEvents, createConversationRuntime } from '@todex/protocol/conversationRuntime';
import type { ConversationEvent } from '@todex/protocol/v2';
import { t } from '../i18n';
import type { UsageRecord } from '@todex/protocol/mobileParity';
import { buildChatItems, createChatItemsBuilder, firstFrameRows, providerNoticeText, providerTriggerText, turnUsageByTurn } from './chatItems';

const event = (sequence: number, type: string, payload: Record<string, unknown> = {}): ConversationEvent => ({
  schemaVersion: 2, eventId: `e${sequence}`, conversationId: 'c', sequence, time: '2026-10-01T00:00:00Z', type, payload,
});

const project = (...events: ConversationEvent[]) => applyConversationRuntimeEvents(createConversationRuntime('c', 'w'), events).state;

test('messages and folded steps come out newest first; a running turn shows the replying row', () => {
  const running = project(
    event(1, 'message.created', { text: 'list files', turnId: 't', role: 'user' }),
    event(2, 'turn.started', { turnId: 't' }),
    event(3, 'tool.started', { turnId: 't', toolCallId: 'x', toolName: 'ls' }),
  );
  const items = buildChatItems(running, { hasEarlier: true });
  expect(items[items.length - 1]).toEqual({ type: 'loadEarlier', id: 'load-earlier' });
  const kinds = items.map((item) => item.type);
  expect(kinds).toContain('executionGroup');
  const group = items.find((item) => item.type === 'executionGroup');
  expect(group?.type === 'executionGroup' && group.active).toBe(true);

  const done = project(
    event(1, 'turn.started', { turnId: 't' }),
    event(2, 'message.delta', { text: 'Done.', turnId: 't' }),
    event(3, 'turn.completed', { turnId: 't' }),
  );
  const finished = buildChatItems(done, { hasEarlier: false });
  expect(finished.some((item) => item.type === 'replying' || item.type === 'loadEarlier')).toBe(false);
  const reply = finished.find((item) => item.type === 'entry' && item.entry.kind === 'incoming');
  expect(reply?.type === 'entry' && reply.entry.subtitle).toBe('Done.');
  expect(reply?.type === 'entry' && reply.lastOfTurn).toBe(true);
});

test('steps split by a message in the same turn get distinct row ids; only the first run keeps the first id', () => {
  const runtime = project(
    event(1, 'turn.started', { turnId: 't' }),
    event(2, 'tool.started', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(3, 'tool.completed', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(4, 'message.delta', { text: 'Looking further.', turnId: 't' }),
    event(5, 'tool.started', { turnId: 't', toolCallId: 'b', toolName: 'cat' }),
    event(6, 'tool.completed', { turnId: 't', toolCallId: 'b', toolName: 'cat' }),
    event(7, 'turn.completed', { turnId: 't' }),
  );
  const items = buildChatItems(runtime, { hasEarlier: false });
  const groups = items.filter((item) => item.type === 'executionGroup');
  expect(groups).toHaveLength(2);
  const ids = items.map((item) => item.id);
  expect(new Set(ids).size).toBe(ids.length);
  // Newest first: the turn's first run is the later row and keeps its id as more runs arrive.
  expect(groups[1]?.id).toMatch(/#1$/);
  expect(groups[0]?.id).toMatch(/#2$/);
});

test('while a turn runs only its latest step group spins; earlier ones read as done', () => {
  const runtime = project(
    event(1, 'turn.started', { turnId: 't' }),
    event(2, 'tool.started', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(3, 'tool.completed', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(4, 'message.delta', { text: 'Looking further.', turnId: 't' }),
    event(5, 'tool.started', { turnId: 't', toolCallId: 'b', toolName: 'cat' }),
  );
  const groups = buildChatItems(runtime, { hasEarlier: false }).filter((item) => item.type === 'executionGroup');
  // Newest first: the group still working, then the finished one.
  expect(groups.map((item) => item.type === 'executionGroup' && item.active)).toEqual([true, false]);

  // Once the reply streams after the last group, no group spins.
  const replying = project(
    event(1, 'turn.started', { turnId: 't' }),
    event(2, 'tool.started', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(3, 'tool.completed', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(4, 'message.delta', { text: 'Here is the list', turnId: 't' }),
  );
  const items = buildChatItems(replying, { hasEarlier: false });
  expect(items.some((item) => item.type === 'executionGroup' && item.active)).toBe(false);
});

test('a pending approval labels its step group; resolved permission rows are not shown', () => {
  const requested = event(3, 'permission.requested', {
    turnId: 't', permissionId: 'perm_1', kind: 'command', title: 'Run?', details: { command: 'ls' },
    options: [{ optionId: 'a', name: 'Allow once', kind: 'allow_once' }],
  });
  const waiting = project(
    event(1, 'turn.started', { turnId: 't' }),
    event(2, 'tool.started', { turnId: 't', toolCallId: 'x', toolName: 'ls' }),
    requested,
  );
  expect(waiting.pendingPermissions.map((permission) => permission.id)).toEqual(['perm_1']);
  const group = buildChatItems(waiting, { hasEarlier: false }).find((item) => item.type === 'executionGroup');
  expect(group?.type === 'executionGroup' && group.awaitingApproval).toBe(true);

  const answered = applyConversationRuntimeEvents(waiting, [event(4, 'permission.resolved', { turnId: 't', permissionId: 'perm_1', outcome: 'allow_once', optionId: 'a' })]).state;
  const items = buildChatItems(answered, { hasEarlier: false });
  const rows = items.flatMap((item) => (item.type === 'entry' ? [item.entry] : item.type === 'executionGroup' ? item.entries : []));
  expect(rows.some((entry) => entry.title === 'permission.resolved')).toBe(false);
  const after = items.find((item) => item.type === 'executionGroup');
  expect(after?.type === 'executionGroup' && after.awaitingApproval).toBe(false);
});

test('providerTriggerText and providerNoticeText format triggers, plan_handoff, and settings notices', () => {
  const handoffRuntime = project(event(1, 'provider.event', {
    provider: 'claude-code',
    providerMethod: 'plan_handoff',
    metadata: { model: 'claude-opus-5-5', applied: 'now' },
  }));
  const rendered = buildChatItems(handoffRuntime, { hasEarlier: false });
  expect(rendered).toHaveLength(1);
  const handoffEntry = rendered[0]?.type === 'entry' ? rendered[0].entry : undefined;
  expect(handoffEntry?.providerNotice).toBe('plan_handoff');
  if (!handoffEntry) throw new Error('expected handoff entry');
  expect(providerNoticeText(handoffEntry, t, { resolveModelName: () => 'Claude Opus 5.5' }))
    .toBe(t('chat.providerNotice.planHandoff', { model: 'Claude Opus 5.5' }));

  const noticeEntry = (extra: Partial<Parameters<typeof providerNoticeText>[0]>): Parameters<typeof providerNoticeText>[0] => ({
    id: 'p', kind: 'system', title: 'provider.event', subtitle: '', raw: '', at: 1, ...extra,
  });

  expect(providerTriggerText(noticeEntry({ title: 'turn.started', providerTrigger: 'cron' }), t, 'Claude Code'))
    .toBe(t('chat.providerTurn.cron', { agent: 'Claude Code' }));

  expect(providerNoticeText(noticeEntry({
    providerNotice: 'plan_handoff', providerNoticeModel: 'claude-opus-5-5', providerNoticeApplied: 'next_turn',
  }), t)).toBe(t('chat.providerNotice.planHandoffNextTurn', { model: 'claude-opus-5-5' }));

  expect(providerNoticeText(noticeEntry({ providerNotice: 'plan_handoff' }), t))
    .toBe(t('chat.providerNotice.planHandoffNoModel'));

  expect(providerNoticeText(noticeEntry({
    subtitle: 'evicted', providerNotice: 'background_tasks_ended',
  }), t, { agentName: 'Claude Code' })).toBe(t('chat.providerNotice.backgroundTasksEnded', {
    agent: 'Claude Code',
    reason: t('chat.backgroundEnded.evicted', { agent: 'Claude Code' }),
  }));

  expect(providerNoticeText(noticeEntry({
    providerNotice: 'auto_mode_unavailable', providerNoticeCause: 'settings', providerNoticeSettingsSource: 'projectSettings',
  }), t, { agentName: 'Claude Code' })).toBe(t('chat.providerNotice.autoModeDisabledBySettings', {
    agent: 'Claude Code',
    layer: t('chat.settingsSource.projectSettings'),
    ask: t('chat.permissionAsk'),
  }));
});

test('a rebuild keeps the rows an update did not touch', () => {
  const build = createChatItemsBuilder();
  const first = project(
    event(1, 'message.created', { text: 'hello', turnId: 't1', role: 'user' }),
    event(2, 'turn.started', { turnId: 't1' }),
    event(3, 'message.delta', { text: 'Hi', turnId: 't1' }),
    event(4, 'turn.completed', { turnId: 't1' }),
    event(5, 'message.created', { text: 'more', turnId: 't2', role: 'user' }),
    event(6, 'turn.started', { turnId: 't2' }),
    event(7, 'message.delta', { text: 'On it', turnId: 't2' }),
  );
  const before = build(first, { hasEarlier: false });
  const next = applyConversationRuntimeEvents(first, [event(8, 'message.delta', { text: ' now', turnId: 't2' })]).state;
  const after = build(next, { hasEarlier: false });
  const byId = new Map(before.map((item) => [item.id, item]));
  // The streaming reply is new; the earlier exchange keeps its objects.
  const changed = after.filter((item) => byId.get(item.id) !== item);
  expect(changed).toHaveLength(1);
  expect(changed[0]?.type === 'entry' && changed[0].entry.kind).toBe('incoming');
  expect(after.length).toBe(before.length);
});

test('providerNoticeText leads Codex warnings and auto-reviews with their own text', () => {
  const runtime = project(
    event(1, 'provider.event', { provider: 'codex', providerMethod: 'provider_warning', metadata: { kind: 'config', reason: 'x is ignored' } }),
    event(2, 'provider.event', { provider: 'codex', providerMethod: 'auto_review', metadata: { status: 'denied', reason: 'rm -rf build' } }),
    event(3, 'provider.event', { provider: 'codex', providerMethod: 'auto_review', metadata: { status: 'strictReviewRequired' } }),
  );
  const entries = buildChatItems(runtime, { hasEarlier: false })
    .flatMap((item) => (item.type === 'entry' ? [item.entry] : []))
    .reverse();
  expect(entries.map((entry) => providerNoticeText(entry, t, { agentName: 'Codex' }))).toEqual([
    t('chat.providerNotice.withSubject', { notice: t('chat.providerNotice.configWarning', { agent: 'Codex' }), subject: 'x is ignored' }),
    t('chat.providerNotice.withSubject', { notice: t('chat.providerNotice.autoReviewDenied', { agent: 'Codex' }), subject: 'rm -rf build' }),
    t('chat.providerNotice.autoReviewNeedsPerson', { agent: 'Codex' }),
  ]);
});

test('a plan review is a row of its own, kept after it is answered', () => {
  const details = { tool_name: 'ExitPlanMode', input: { plan: '1. Read\n2. Edit' } };
  const asked = project(
    event(1, 'message.created', { text: 'plan it', turnId: 't', role: 'user' }),
    event(2, 'turn.started', { turnId: 't' }),
    event(3, 'permission.requested', { turnId: 't', permissionId: 'p', kind: 'plan', details }),
  );
  const plan = (runtime: typeof asked) => buildChatItems(runtime, { hasEarlier: false })
    .find((item) => item.type === 'entry' && item.entry.plan !== undefined);
  const row = plan(asked);
  expect(row?.type === 'entry' && row.entry.plan).toBe('1. Read\n2. Edit');
  const answered = applyConversationRuntimeEvents(asked, [
    event(4, 'permission.resolved', { turnId: 't', permissionId: 'p', decision: 'allow' }),
    event(5, 'turn.completed', { turnId: 't' }),
  ]).state;
  expect(plan(answered)).toBeDefined();
});

test('the agent narrating between steps is a row of its own between two step groups', () => {
  const runtime = project(
    event(1, 'message.created', { text: 'go', turnId: 't', role: 'user' }),
    event(2, 'turn.started', { turnId: 't' }),
    event(3, 'tool.started', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(4, 'tool.completed', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(5, 'message.delta', { provider: 'pi', turnId: 't', delta: { type: 'text_delta', contentIndex: 1, delta: 'Now the tests.' },
      block: { category: 'assistant_progress', id: 'm-1-assistant_progress-1', turnId: 't', phase: 'delta', contentIndex: 1 } }),
    event(6, 'tool.started', { turnId: 't', toolCallId: 'b', toolName: 'pnpm' }),
  );
  const items = buildChatItems(runtime, { hasEarlier: false }).reverse();
  expect(items.map((item) => item.type)).toEqual(['entry', 'executionGroup', 'entry', 'executionGroup']);
  const narration = items[2];
  expect(narration?.type === 'entry' && narration.entry.category).toBe('assistant_progress');
  const [first, second] = items.filter((item) => item.type === 'executionGroup');
  expect(first?.type === 'executionGroup' && first.active).toBe(false);
  expect(second?.type === 'executionGroup' && second.active).toBe(true);
});

test('only the newest failure since the last message offers a retry, and not while a turn runs', () => {
  const failedTurn = project(
    event(1, 'message.created', { text: 'go', turnId: 't', role: 'user' }),
    event(2, 'turn.started', { turnId: 't' }),
    event(3, 'turn.failed', { turnId: 't', message: 'boom' }),
  );
  const retryRows = (runtime: typeof failedTurn) => buildChatItems(runtime, { hasEarlier: false }).filter((item) => item.type === 'entry' && item.retry);
  expect(retryRows(failedTurn)).toHaveLength(1);
  const asked = applyConversationRuntimeEvents(failedTurn, [
    event(4, 'message.created', { text: 'again', turnId: 't2', role: 'user' }),
    event(5, 'turn.started', { turnId: 't2' }),
  ]).state;
  expect(retryRows(asked)).toHaveLength(0);
});

test('background tasks the agent waits on replace the replying row and keep their launching call running', () => {
  const now = new Date().toISOString();
  const waiting = project(
    event(1, 'message.created', { text: 'watch it', turnId: 't', role: 'user' }),
    event(2, 'turn.started', { turnId: 't' }),
    event(3, 'tool.started', { turnId: 't', toolCallId: 'toolu_1', toolName: 'Bash', block: { id: 'toolu_1', turnId: 't', category: 'tool', phase: 'started' } }),
    event(4, 'tool.completed', { turnId: 't', toolCallId: 'toolu_1', toolName: 'Bash', block: { id: 'toolu_1', turnId: 't', category: 'tool', phase: 'completed' } }),
    event(5, 'turn.completed', { turnId: 't' }),
    event(6, 'provider.event', { provider: 'claude-code', providerMethod: 'background_tasks_pending', metadata: {
      tasks: [{ taskId: 'b1', taskType: 'local_bash', toolUseId: 'toolu_1', startedAt: now }, { taskId: 'old', startedAt: '2020-01-01T00:00:00Z' }],
    } }),
  );
  const items = buildChatItems(waiting, { hasEarlier: false });
  const trailing = items[0];
  expect(trailing?.type).toBe('backgroundTasks');
  // Tasks past the horizon are gone even without an end event.
  expect(trailing?.type === 'backgroundTasks' && trailing.tasks.map((task) => task.taskId)).toEqual(['b1']);
  expect(trailing?.type === 'backgroundTasks' && Object.keys(trailing.launchers)).toEqual(['toolu_1']);
  const group = items.find((item) => item.type === 'executionGroup');
  expect(group?.type === 'executionGroup' && group.background.length).toBe(1);
  expect(items.some((item) => item.type === 'replying')).toBe(false);

  const ended = applyConversationRuntimeEvents(waiting, [event(7, 'provider.event', { provider: 'claude-code', providerMethod: 'background_tasks_ended', metadata: {} })]).state;
  expect(buildChatItems(ended, { hasEarlier: false }).some((item) => item.type === 'backgroundTasks')).toBe(false);
});

test('only the conversation\'s newest reply is marked as the place a fork keeps everything', () => {
  const runtime = project(
    event(1, 'message.created', { text: 'one', turnId: 't1', role: 'user' }),
    event(2, 'turn.started', { turnId: 't1' }),
    event(3, 'message.delta', { text: 'First.', turnId: 't1' }),
    event(4, 'turn.completed', { turnId: 't1' }),
    event(5, 'message.created', { text: 'two', turnId: 't2', role: 'user' }),
    event(6, 'turn.started', { turnId: 't2' }),
    event(7, 'message.delta', { text: 'Second.', turnId: 't2' }),
    event(8, 'turn.completed', { turnId: 't2' }),
  );
  const replies = buildChatItems(runtime, { hasEarlier: false }).filter((item) => item.type === 'entry' && item.entry.kind === 'incoming');
  expect(replies.map((item) => item.type === 'entry' && [item.entry.subtitle, item.newestReply])).toEqual([['Second.', true], ['First.', false]]);
});

test('the first frame mounts about a screen of text: ten short rows, few long replies', () => {
  const turns = (count: number, reply: string) => project(...Array.from({ length: count }, (_, index) => [
    event(index * 4 + 1, 'message.created', { text: `question ${index}`, turnId: `t${index}`, role: 'user' }),
    event(index * 4 + 2, 'turn.started', { turnId: `t${index}` }),
    event(index * 4 + 3, 'message.delta', { text: reply, turnId: `t${index}` }),
    event(index * 4 + 4, 'turn.completed', { turnId: `t${index}` }),
  ]).flat());
  expect(firstFrameRows(buildChatItems(turns(12, 'Short answer.'), { hasEarlier: false }))).toBe(10);
  // Newest first: the long reply and the question it answers.
  expect(firstFrameRows(buildChatItems(turns(12, 'x'.repeat(50_000)), { hasEarlier: false }))).toBe(2);
  expect(firstFrameRows(buildChatItems(turns(12, 'x'.repeat(1_200)), { hasEarlier: false }))).toBe(5);
  expect(firstFrameRows([])).toBe(2);
});

describe('a long reply', () => {
  // 40 paragraphs of 500 characters: about 20 KB, split into runs of about 2,500.
  const paragraphs = Array.from({ length: 40 }, (_, index) => `${index} ${'w'.repeat(497)}`);
  const text = paragraphs.join('\n\n');
  const reply = (body: string, done: boolean) => project(
    event(1, 'message.created', { text: 'write it', turnId: 't', role: 'user' }),
    event(2, 'turn.started', { turnId: 't' }),
    event(3, 'message.delta', { text: body, turnId: 't' }),
    ...(done ? [event(4, 'turn.completed', { turnId: 't' })] : []),
  );
  const replyRows = (items: ReturnType<typeof buildChatItems>) => items.filter((item) => item.type === 'entry' && item.entry.kind === 'incoming');

  test('is split into rows of runs of its blocks; the first keeps its id, only the last has the footer', () => {
    const rows = replyRows(buildChatItems(reply(text, true), { hasEarlier: false }));
    expect(rows.length).toBe(8);
    // Newest first: the reply's last run is the first row.
    const chronological = [...rows].reverse();
    const blocks = chronological.flatMap((row) => (row.type === 'entry' ? row.part?.blocks ?? [] : []));
    expect(blocks.map((block) => ('text' in block ? block.text : ''))).toEqual(paragraphs);
    expect(chronological.map((row) => row.type === 'entry' && row.lastOfTurn)).toEqual([false, false, false, false, false, false, false, true]);
    expect(chronological.map((row) => row.type === 'entry' && row.part?.continued)).toEqual([false, true, true, true, true, true, true, true]);
    const entryId = chronological[0]?.type === 'entry' ? chronological[0].entry.id : '';
    expect(chronological[0]?.id).toBe(entryId);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  });

  test('mounts only its newest runs in the first frame', () => {
    const items = buildChatItems(reply(text, true), { hasEarlier: false });
    expect(firstFrameRows(items)).toBe(2);
  });

  test('streaming, keeps the rows of its earlier runs as more text arrives', () => {
    const build = createChatItemsBuilder();
    const before = replyRows(build(reply(text, false), { hasEarlier: false }));
    const after = replyRows(build(reply(`${text} more`, false), { hasEarlier: false }));
    expect(after.length).toBe(before.length);
    // Only the last run (newest first: the first row) changed.
    expect(after[0]).not.toBe(before[0]);
    expect(after.slice(1).every((row, index) => row === before[index + 1])).toBe(true);
  });

  test('a mid-length reply keeps one row and carries its parsed blocks', () => {
    const rows = replyRows(buildChatItems(reply(paragraphs.slice(0, 10).join('\n\n'), true), { hasEarlier: false }));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.type === 'entry' && rows[0].part?.blocks.length).toBe(10);
    expect(rows[0]?.type === 'entry' && rows[0].lastOfTurn).toBe(true);
  });
});

describe('turn usage', () => {
  const record = (id: string, turnId: string | undefined, model: string, tokens: Partial<UsageRecord> = {}): UsageRecord => ({
    id, conversationId: 'c', provider: 'codex', model, inputTokens: 100, outputTokens: 10, cachedInputTokens: 50, cacheWriteTokens: 5, updatedAt: 0,
    ...(turnId ? { turnId } : {}), ...tokens,
  });

  it('sums each turn and lists its models in the order first seen', () => {
    // Newest first, as the runtime keeps them.
    const usage = turnUsageByTurn([record('3', 't1', 'small'), record('2', 't1', 'large', { cacheSemantics: 'additional' }), record('1', 't1', 'small'), record('0', undefined, 'x')]);
    expect(usage.get('t1')).toEqual({ input: 300, output: 30, cacheRead: 150, cacheWrite: 15, total: 385, models: ['small', 'large'] });
    expect(usage.size).toBe(1);
  });

  it('goes on the turn\'s last reply, and only that row changes when it grows', () => {
    const runtime = project(
      event(1, 'message.created', { text: 'hi', turnId: 't', role: 'user' }),
      event(2, 'turn.started', { turnId: 't' }),
      event(3, 'message.delta', { text: 'Hello.', turnId: 't' }),
      event(4, 'turn.completed', { turnId: 't' }),
    );
    const build = createChatItemsBuilder();
    const first = build({ ...runtime, usageRecords: [record('1', 't', 'm')] }, { hasEarlier: false });
    const reply = first.find((item) => item.type === 'entry' && item.entry.kind === 'incoming');
    expect(reply?.type === 'entry' && reply.usage?.input).toBe(100);
    const prompt = first.find((item) => item.type === 'entry' && item.entry.kind === 'outgoing');
    expect(prompt?.type === 'entry' && prompt.usage).toBeUndefined();

    const same = build({ ...runtime, usageRecords: [record('1', 't', 'm')] }, { hasEarlier: false });
    expect(same.find((item) => item.id === reply?.id)).toBe(reply);
    const grown = build({ ...runtime, usageRecords: [record('2', 't', 'm'), record('1', 't', 'm')] }, { hasEarlier: false });
    const next = grown.find((item) => item.id === reply?.id);
    expect(next).not.toBe(reply);
    expect(next?.type === 'entry' && next.usage?.input).toBe(200);
    expect(grown.find((item) => item.id === prompt?.id)).toBe(prompt);
  });
});

test('a rollback shows as its own row', () => {
  const rolledBack = project(
    event(1, 'turn.started', { turnId: 't' }),
    event(2, 'message.delta', { text: 'Done.', turnId: 't' }),
    event(3, 'turn.completed', { turnId: 't' }),
    event(4, 'checkpoint.restored', { checkpointId: 't', turnId: 't', mode: 'filesOnly', undoCheckpointId: 'u', changedFiles: 3 }),
  );
  const notice = buildChatItems(rolledBack, { hasEarlier: false }).find((item) => item.type === 'entry' && item.entry.checkpointRestore);
  expect(notice?.type === 'entry' && notice.entry.checkpointRestore).toEqual({ mode: 'filesOnly', changedFiles: 3, inFork: false });
});
