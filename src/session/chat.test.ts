import type { HistoryDecryptor } from '@todex/protocol/historyEncryption';
import { V2ApiClient, type ConversationEvent, type ConversationManifest } from '@todex/protocol/v2';
import type { SecureRequest, SecureTransport } from '@todex/protocol/secureTransport';
import { ChatSession } from './chat';
import { INITIAL_LINK_STATUS, type LinkEvents, type LinkHandle, type LinkStatus } from './link';
import { createStore } from './store';

const event = (sequence: number, type: string, payload: Record<string, unknown> = {}): ConversationEvent => ({
  schemaVersion: 2, eventId: `e${sequence}`, conversationId: 'c1', sequence, time: '2026-10-01T00:00:00Z', type, payload,
});

/** A turn started at 1 that is still running, then deltas up to `length`. */
const journal = (length: number) => [event(1, 'turn.started', { turnId: 't1' }), ...Array.from({ length: length - 1 }, (_, index) => event(index + 2, 'message.delta', { text: `${index} `, turnId: 't1' }))];

function setup(events: ConversationEvent[]) {
  const commands: { type: string; payload: Record<string, unknown> }[] = [];
  const createBodies: unknown[] = [];
  const json = (value: unknown) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(value)) });
  const transport: SecureTransport = {
    mode: 'v2',
    fetch: async (request: SecureRequest) => {
      const query = new URLSearchParams(typeof request.query === 'string' ? request.query : request.path.split('?')[1] ?? '');
      if (request.method === 'POST' && request.path === '/v2/conversations') {
        createBodies.push(JSON.parse(typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body)));
        const manifest: ConversationManifest = { schemaVersion: 3, id: 'new1', provider: 'codex', ownerId: 'o', workspace: '/w', status: 'idle', lastSequence: 0, createdAt: '', updatedAt: '' };
        return json(manifest);
      }
      const limit = Number(query.get('limit'));
      if (query.has('beforeSequence')) {
        const before = Number(query.get('beforeSequence'));
        const page = events.filter((item) => item.sequence <= before).slice(-limit);
        return json({ conversationId: 'c1', fromSequence: page[0]?.sequence ?? 0, nextSequence: 0, hasMore: (page[0]?.sequence ?? 1) > 1, events: page });
      }
      const after = Number(query.get('afterSequence'));
      const page = events.filter((item) => item.sequence > after).slice(0, limit);
      return json({ conversationId: 'c1', fromSequence: after, nextSequence: 0, hasMore: events.some((item) => item.sequence > (page[page.length - 1]?.sequence ?? after)), events: page });
    },
    fetchStream: async () => { throw new Error('unused'); },
    openSocket: () => { throw new Error('unused'); },
  };
  const status = createStore<LinkStatus>({ ...INITIAL_LINK_STATUS, phase: 'open' });
  const link: LinkHandle = {
    id: 'b1', status,
    request: async (type, payload) => { commands.push({ type, payload }); return type === 'conversation.prompt' ? { turnId: 't9' } : {}; },
    api: () => new V2ApiClient({ serverUrl: 'http://h', transport, historyEncryption: true }),
    fetch: (request) => transport.fetch(request),
  };
  let events_: LinkEvents = {};
  // Plaintext journal: decryption passes events through.
  const decryptor: Pick<HistoryDecryptor, 'decryptPage' | 'decryptEvents'> = {
    decryptPage: async (page) => page,
    decryptEvents: async (wire) => [...wire],
  };
  const created: string[] = [];
  const deps = {
    links: { link: () => link, listen: (listener: LinkEvents) => { events_ = listener; return () => undefined; } },
    decryptor: async () => decryptor,
    onCreated: (_backendId: string, manifest: ConversationManifest) => { created.push(manifest.id); },
  };
  const live = (item: ConversationEvent) => events_.onMessage?.(link, { type: 'conversation.event', payload: item }, { type: 'conversation.event', delivery: 'live', payload: item });
  const serverError = (payload: Record<string, unknown>) => events_.onMessage?.(link, { type: 'server.error', payload }, { type: 'server.error', payload });
  const flush = async () => { for (let index = 0; index < 50; index += 1) await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); };
  return { deps, commands, live, serverError, flush, created, events, createBodies };
}

test('opens from the journal tail, subscribes after it, and pages earlier history below the floor', async () => {
  const { deps, commands, flush } = setup(journal(250));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 250, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  const state = chat.state.get();
  expect(state.runtime?.appliedSequence).toBe(250);
  expect(state.hasEarlier).toBe(true);
  expect(commands.find((command) => command.type === 'conversation.subscribe')?.payload).toMatchObject({ conversationId: 'c1', afterSequence: 250, historyEncryption: 1 });
  const before = state.runtime?.timeline.length ?? 0;
  await chat.loadEarlier();
  expect(chat.state.get().runtime?.timeline.length).toBeGreaterThanOrEqual(before);
  // No user message below the window: one tap pages back to the journal's start.
  expect(chat.state.get().hasEarlier).toBe(false);
});

test('load earlier pages back to the previous user message, not one fixed page', async () => {
  const prompt = (sequence: number, text: string) => event(sequence, 'message.created', { role: 'user', text, turnId: `t${sequence}` });
  const events = journal(400);
  events[9] = prompt(10, 'first task');
  events[119] = prompt(120, 'second task');
  const { deps, flush } = setup(events);
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 400, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  const outgoing = () => chat.state.get().runtime?.timeline.filter((entry) => entry.kind === 'outgoing').map((entry) => entry.subtitle) ?? [];
  expect(outgoing()).toEqual([]);
  await chat.loadEarlier();
  // Two pages (201–300, 101–200) to reach the prompt at 120; the one at 10 waits for the next tap.
  expect(outgoing()).toEqual(['second task']);
  expect(chat.state.get().hasEarlier).toBe(true);
  await chat.loadEarlier();
  expect(outgoing()).toEqual(['second task', 'first task']);
  expect(chat.state.get().hasEarlier).toBe(false);
});

test('a live event past a gap fills the gap forward; the running turn below the window is found for stop', async () => {
  const setupResult = setup(journal(250));
  const { deps, commands, live, flush, events } = setupResult;
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 250, running: true, readOnly: false }, deps);
  chat.open();
  await flush();
  expect(chat.state.get().runtime?.activeTurnId).toBe('t1');
  events.push(event(251, 'message.delta', { text: 'a', turnId: 't1' }), event(252, 'message.delta', { text: 'b', turnId: 't1' }));
  live(events[251]);
  await flush();
  expect(chat.state.get().runtime?.appliedSequence).toBe(252);
  await chat.stop();
  expect(commands.find((command) => command.type === 'conversation.cancel')?.payload).toEqual({ conversationId: 'c1', turnId: 't1' });
});

test('a draft is created on its first prompt, then prompted', async () => {
  const { deps, commands, created, flush } = setup([]);
  const chat = new ChatSession('b1', { kind: 'draft', workspaceId: 'none', workspacePath: '', scratch: true, provider: 'codex' }, deps);
  chat.open();
  expect(await chat.send('hello', { model: 'gpt', reasoningEffort: 'high' })).toBe(true);
  await flush();
  expect(created).toEqual(['new1']);
  expect(chat.state.get().conversationId).toBe('new1');
  expect(commands.map((command) => command.type)).toEqual(['conversation.subscribe', 'conversation.prompt']);
  expect(commands[1].payload).toEqual({ conversationId: 'new1', text: 'hello', model: 'gpt', reasoningEffort: 'high' });
});

test('a prompt carries run modes and attachments, and may have no text', async () => {
  const { deps, commands, flush } = setup(journal(3));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  const content = [{ type: 'localImage' as const, path: '/tmp/todex/file/u1/a.png' }];
  expect(await chat.send('', { permissionMode: 'auto', workMode: 'plan', content })).toBe(true);
  expect(commands.find((command) => command.type === 'conversation.prompt')?.payload).toEqual({
    conversationId: 'c1', text: '', permissionMode: 'auto', workMode: 'plan', content,
  });
  expect(await chat.send('  ', {})).toBe(false);
});

test('a draft switches agent until its conversation exists', async () => {
  const { deps, createBodies, flush } = setup([]);
  const chat = new ChatSession('b1', { kind: 'draft', workspaceId: 'none', workspacePath: '', scratch: true, provider: 'codex' }, deps);
  chat.open();
  expect(chat.switchDraftProvider('claude-code')).toBe(true);
  await chat.send('hello');
  await flush();
  expect(createBodies).toEqual([expect.objectContaining({ provider: 'claude-code', scratchWorkspace: true })]);
  expect(chat.switchDraftProvider('codex')).toBe(false);
});

test('a subscription the backend ended is reported and subscribed again', async () => {
  const { deps, commands, serverError, flush } = setup(journal(10));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 10, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  serverError({ code: 'EVENT_STREAM_CLOSED', message: 'replay failed', conversationId: 'c1' });
  await flush();
  expect(chat.state.get().error).toBe('replay failed');
  expect(commands.filter((command) => command.type === 'conversation.subscribe')).toHaveLength(2);
});

test('a hole the journal cannot fill stops the forward fill instead of refetching it', async () => {
  // Sequence 12 never exists: the journal jumps from 11 to 13.
  const events = [...journal(11), event(13, 'message.delta', { text: 'x', turnId: 't1' })];
  const { deps, live, flush } = setup(events);
  const fetches = jest.fn();
  const original = deps.links.link;
  deps.links.link = () => {
    const link = original();
    const api = link.api();
    if (api) {
      const replay = api.replayEvents.bind(api);
      api.replayEvents = (...args: Parameters<typeof replay>) => { fetches(); return replay(...args); };
    }
    return { ...link, api: () => api };
  };
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 11, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  live(events[11]);
  await flush();
  const after = fetches.mock.calls.length;
  expect(chat.state.get().error).toBeTruthy();
  live(event(14, 'message.delta', { text: 'y', turnId: 't1' }));
  await flush();
  expect(fetches.mock.calls.length).toBe(after);
});

test('a prompt can carry attached skills alone', async () => {
  const { deps, commands, flush } = setup(journal(3));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  const skills = [{ resourceId: 'r1', name: 'review' }];
  expect(await chat.send('', { skills })).toBe(true);
  expect(commands.find((command) => command.type === 'conversation.prompt')?.payload).toEqual({ conversationId: 'c1', text: '', skills });
});

test('a question answer carries its data, then the chat catches up with the journal', async () => {
  const { deps, commands, flush, events } = setup(journal(2));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 2, running: true, readOnly: false }, deps);
  chat.open();
  await flush();
  // The resolution was missed live: the catch-up after answering brings it in.
  events.push(
    event(3, 'permission.requested', { turnId: 't1', permissionId: 'perm_q', kind: 'user_input', options: [{ optionId: 'ans', name: 'Answer', kind: 'answer' }] }),
    event(4, 'permission.resolved', { turnId: 't1', permissionId: 'perm_q', outcome: 'answer', optionId: 'ans' }),
  );
  const permission = { id: 'perm_q', turnId: 't1', event: events[2], payload: {} };
  const data = { answers: { q0: { answers: ['Rust'] } } };
  expect(await chat.respond(permission, { optionId: 'ans', name: 'Answer', kind: 'answer' }, data)).toBe(true);
  await flush();
  expect(commands.find((command) => command.type === 'conversation.permission.respond')?.payload).toEqual({
    conversationId: 'c1', permissionId: 'perm_q', decision: { outcome: 'answer', optionId: 'ans', data },
  });
  expect(chat.state.get().runtime?.appliedSequence).toBe(4);
  expect(chat.state.get().runtime?.pendingPermissions).toEqual([]);
});

test('a scheduled conversation queues messages; send now, reschedule and cancel go to the backend', async () => {
  const { deps, commands, flush } = setup(journal(2));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 2, running: false, readOnly: false }, { ...deps, newItemId: () => 'm1' });
  chat.open();
  await flush();
  chat.syncSchedule({ at: '2030-01-01T09:00:00.000Z' });
  expect(await chat.send('later', { model: 'gpt' })).toBe(true);
  expect(commands.at(-1)).toEqual({ type: 'conversation.queue.add', payload: { conversationId: 'c1', itemId: 'm1', text: 'later', model: 'gpt' } });
  expect(await chat.sendScheduledNow()).toBe(true);
  expect(commands.at(-1)).toEqual({ type: 'conversation.queue.resume', payload: { conversationId: 'c1' } });
  expect(chat.state.get().schedule).toBeNull();
  // An interrupted schedule holds nothing: messages are prompted again.
  chat.syncSchedule({ at: '2030-01-01T09:00:00.000Z', interrupted: true });
  await chat.send('now');
  expect(commands.at(-1)?.type).toBe('conversation.prompt');
  await chat.reschedule(new Date('2031-02-03T04:05:06.000Z'));
  expect(commands.at(-1)).toEqual({ type: 'conversation.schedule', payload: { conversationId: 'c1', at: '2031-02-03T04:05:06.000Z' } });
  await chat.reschedule(null);
  expect(commands.at(-1)).toEqual({ type: 'conversation.schedule', payload: { conversationId: 'c1', at: null } });
});

test('afterPlan is forwarded on prompt and queue, and plan_handoff distinguishes replay from live events', async () => {
  const handoffEvent = event(3, 'provider.event', { provider: 'claude-code', providerMethod: 'plan_handoff', metadata: { model: 'claude-opus-5-5', applied: 'now' } });
  const { deps, commands, flush, live } = setup([...journal(2), handoffEvent]);
  const handoffs: { backendId: string; conversationId: string; sequence: number; live: boolean }[] = [];
  const chat = new ChatSession(
    'b1',
    { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: false, readOnly: false },
    { ...deps, newItemId: () => 'm2', onPlanHandoff: (backendId, conversationId, sequence, isLive) => handoffs.push({ backendId, conversationId, sequence, live: isLive }) },
  );
  chat.open();
  await flush();
  expect(handoffs).toEqual([{ backendId: 'b1', conversationId: 'c1', sequence: 3, live: false }]);

  live(event(4, 'provider.event', { provider: 'claude-code', providerMethod: 'plan_handoff', metadata: { model: 'claude-opus-5-5', applied: 'now' } }));
  await flush();
  expect(handoffs).toEqual([
    { backendId: 'b1', conversationId: 'c1', sequence: 3, live: false },
    { backendId: 'b1', conversationId: 'c1', sequence: 4, live: true },
  ]);

  const afterPlan = { model: 'claude-opus-5-5', reasoningEffort: 'low', permissionMode: 'auto' as const };
  expect(await chat.send('plan it', { workMode: 'plan', model: 'claude-fable-5-2', afterPlan })).toBe(true);
  expect(commands.find((command) => command.type === 'conversation.prompt')?.payload).toEqual({
    conversationId: 'c1', text: 'plan it', workMode: 'plan', model: 'claude-fable-5-2', afterPlan,
  });

  chat.syncSchedule({ at: '2030-01-01T09:00:00.000Z' });
  expect(await chat.send('queued plan', { workMode: 'plan', afterPlan })).toBe(true);
  expect(commands.at(-1)).toEqual({
    type: 'conversation.queue.add', payload: { conversationId: 'c1', itemId: 'm2', text: 'queued plan', workMode: 'plan', afterPlan },
  });
});
