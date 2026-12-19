import type { HistoryDecryptor } from '@todex/protocol/historyEncryption';
import { V2ApiClient, type ConversationEvent, type ConversationManifest, type ProviderCapabilities, type ProviderDescriptor } from '@todex/protocol/v2';
import type { SecureRequest, SecureTransport } from '@todex/protocol/secureTransport';
import { t } from '../i18n';
import { ChatSession, type ChatDeps } from './chat';
import { ProtocolCommandError } from './commands';
import { INITIAL_LINK_STATUS, type LinkEvents, type LinkHandle, type LinkStatus } from './link';
import { createStore } from './store';
import { SentAttachmentReceipts } from './sentAttachments';

const event = (sequence: number, type: string, payload: Record<string, unknown> = {}): ConversationEvent => ({
  schemaVersion: 2, eventId: `e${sequence}`, conversationId: 'c1', sequence, time: '2026-10-01T00:00:00Z', type, payload,
});

/** A finished two-event turn, for tests about what a prompt carries. */
const finished = () => [event(1, 'turn.started', { turnId: 't1' }), event(2, 'turn.completed', { turnId: 't1' })];

/** A turn started at 1 that is still running, then deltas up to `length`. */
const journal = (length: number) => [event(1, 'turn.started', { turnId: 't1' }), ...Array.from({ length: length - 1 }, (_, index) => event(index + 2, 'message.delta', { text: `${index} `, turnId: 't1' }))];

/**
 * `summary` stands in for a `detail=summary` page's version of an event (the backend strips process payloads).
 * `hold`: each history page is answered once it resolves (a slow link).
 */
function setup(events: ConversationEvent[], summary: (item: ConversationEvent) => ConversationEvent = (item) => item, hold?: () => Promise<void>) {
  const commands: { type: string; payload: Record<string, unknown> }[] = [];
  /** The command id each request named (undefined: the link makes one). */
  const ids: (string | undefined)[] = [];
  const replays: { before?: number; after?: number; detail: string | null }[] = [];
  const createBodies: unknown[] = [];
  const patches: { path: string; body: unknown }[] = [];
  const json = (value: unknown) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(value)) });
  /** Answers for other GET paths (checkpoints, turns), by path without its query. */
  const routes: Record<string, (query: URLSearchParams) => unknown> = {};
  const transport: SecureTransport = {
    mode: 'v2',
    fetch: async (request: SecureRequest) => {
      const query = new URLSearchParams(typeof request.query === 'string' ? request.query : request.path.split('?')[1] ?? '');
      const route = routes[request.path.split('?')[0]];
      if (route) return json(route(query));
      if (request.method === 'POST' && request.path === '/v2/conversations') {
        createBodies.push(JSON.parse(typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body)));
        const manifest: ConversationManifest = { schemaVersion: 3, id: 'new1', provider: 'codex', ownerId: 'o', workspace: '/w', status: 'idle', lastSequence: 0, createdAt: '', updatedAt: '' };
        return json(manifest);
      }
      if (request.method === 'PATCH') {
        patches.push({ path: request.path, body: JSON.parse(typeof request.body === 'string' ? request.body : new TextDecoder().decode(request.body)) });
        const manifest: ConversationManifest = { schemaVersion: 3, id: 'c1', provider: 'codex', ownerId: 'o', workspace: '/w', status: 'idle', lastSequence: 0, createdAt: '', updatedAt: '' };
        return json(manifest);
      }
      await hold?.();
      const limit = Number(query.get('limit'));
      const detail = query.get('detail');
      const shown = (list: ConversationEvent[]) => (detail === 'summary' ? list.map(summary) : list);
      if (query.has('beforeSequence')) {
        const before = Number(query.get('beforeSequence'));
        replays.push({ before, detail });
        const page = shown(events.filter((item) => item.sequence <= before).slice(-limit));
        return json({ conversationId: 'c1', fromSequence: page[0]?.sequence ?? 0, nextSequence: 0, hasMore: (page[0]?.sequence ?? 1) > 1, events: page });
      }
      const after = Number(query.get('afterSequence'));
      replays.push({ after, detail });
      const page = shown(events.filter((item) => item.sequence > after).slice(0, limit));
      return json({ conversationId: 'c1', fromSequence: after, nextSequence: 0, hasMore: events.some((item) => item.sequence > (page[page.length - 1]?.sequence ?? after)), events: page });
    },
    fetchStream: async () => { throw new Error('unused'); },
    openSocket: () => { throw new Error('unused'); },
  };
  const status = createStore<LinkStatus>({ ...INITIAL_LINK_STATUS, phase: 'open' });
  /** Answers by command type; a thrown error is the backend refusing it. */
  const answers: Record<string, (payload: Record<string, unknown>) => Record<string, unknown>> = {};
  const link: LinkHandle = {
    id: 'b1', status,
    request: async (type, payload, _timeoutMs, id) => {
      commands.push({ type, payload });
      ids.push(id);
      const answer = answers[type];
      if (answer) return answer(payload);
      return type === 'conversation.prompt' ? { turnId: 't9' } : {};
    },
    api: () => new V2ApiClient({ serverUrl: 'http://h', transport, historyEncryption: true }),
    fetch: (request) => transport.fetch(request),
  };
  let events_: LinkEvents = {};
  // Plaintext journal: decryption passes events through.
  const decryptor: Pick<HistoryDecryptor, 'decryptEvents' | 'prefetchKeys'> = {
    decryptEvents: async (wire) => [...wire],
    prefetchKeys: async () => undefined,
  };
  const created: string[] = [];
  const titles: string[] = [];
  const deps = {
    links: { link: () => link, listen: (listener: LinkEvents) => { events_ = listener; return () => undefined; } },
    decryptor: async () => decryptor,
    onCreated: (_backendId: string, manifest: ConversationManifest, title: string) => { created.push(manifest.id); titles.push(title); },
    // Live events wait for a "frame": the next timer turn here.
    schedule: (task: () => void) => { const timer = setTimeout(task, 0); return () => clearTimeout(timer); },
  };
  const live = (item: ConversationEvent) => events_.onMessage?.(link, { type: 'conversation.event', payload: item }, { type: 'conversation.event', delivery: 'live', payload: item });
  /** A subscribe's backfill or a gap fill on the socket: state only, no one-shot effects. */
  const replayed = (item: ConversationEvent) => events_.onMessage?.(link, { type: 'conversation.event', payload: item }, { type: 'conversation.event', delivery: 'replay', payload: item });
  const serverError = (payload: Record<string, unknown>) => events_.onMessage?.(link, { type: 'server.error', payload }, { type: 'server.error', payload });
  /** The socket opened again after a drop. */
  const reconnect = () => events_.onOpen?.(link);
  const flush = async () => {
    for (let round = 0; round < 3; round += 1) {
      for (let index = 0; index < 50; index += 1) await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  /** The conversation's agent (`codex`) reports these capabilities. */
  const capabilities = (caps: Partial<ProviderCapabilities>) => status.set((current) => ({
    ...current,
    providers: [{
      id: 'codex', displayName: 'Codex', available: true, profiles: [], models: [],
      capabilities: { nativeResume: true, cancel: true, permissions: true, toolEvents: true, nativeSkills: false, nativeMcp: false, managedMcp: false, modelSelection: true, ...caps },
    } satisfies ProviderDescriptor],
  }));
  return { deps, commands, ids, live, replayed, serverError, reconnect, flush, created, titles, events, createBodies, patches, replays, answers, capabilities, routes, status };
}

test('opens from the journal tail, subscribes after it, and pages earlier history below the floor', async () => {
  const { deps, commands, flush } = setup(journal(250));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 250, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  const state = chat.state.get();
  expect(state.runtime?.appliedSequence).toBe(250);
  // No user message anywhere: the window reaches back to the journal's start for a whole turn.
  expect(state.hasEarlier).toBe(false);
  expect(state.runtime?.activeTurnId).toBe('t1');
  expect(commands.find((command) => command.type === 'conversation.subscribe')?.payload).toMatchObject({ conversationId: 'c1', afterSequence: 250, historyEncryption: 1 });
});

test('load earlier pages back to the previous user message, not one fixed page', async () => {
  const prompt = (sequence: number, text: string) => event(sequence, 'message.created', { role: 'user', text, turnId: `t${sequence}` });
  const events = journal(700);
  events[199] = prompt(200, 'first task');
  events[419] = prompt(420, 'second task');
  const { deps, flush, replays } = setup(events);
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 700, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  const outgoing = () => chat.state.get().runtime?.timeline.filter((entry) => entry.kind === 'outgoing').map((entry) => entry.subtitle) ?? [];
  // The open's first page (601–700) holds no prompt: it pages back in larger pages (301–600)
  // until the window holds the prompt at 420, and starts there.
  expect(replays.map((replay) => replay.before)).toEqual([700, 600]);
  expect(outgoing()).toEqual(['second task']);
  expect(chat.state.get().runtime?.timeline.some((entry) => (entry.sequence ?? 0) < 420)).toBe(false);
  expect(chat.state.get().hasEarlier).toBe(true);
  let updates = 0;
  let last = chat.state.get().runtime;
  const stop = chat.state.subscribe(() => {
    const runtime = chat.state.get().runtime;
    if (runtime !== last) updates += 1;
    last = runtime;
  });
  await chat.loadEarlier();
  stop();
  // The whole earlier turn (prompt at 200 and its 219 events) lands in one update.
  expect(updates).toBe(1);
  expect(outgoing()).toEqual(['second task', 'first task']);
  expect(chat.state.get().hasEarlier).toBe(true);
  await chat.loadEarlier();
  expect(chat.state.get().hasEarlier).toBe(false);
});

test('a window starts at its prompt turn, the turn start included, and history pages at summary detail', async () => {
  const events = journal(300);
  events[114] = event(115, 'turn.started', { turnId: 't2' });
  events[116] = event(117, 'message.created', { role: 'user', text: 'task', turnId: 't2' });
  const { deps, flush, replays } = setup(events);
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 300, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  const sequences = chat.state.get().runtime?.timeline.map((entry) => entry.sequence ?? 0) ?? [];
  expect(Math.min(...sequences)).toBeGreaterThanOrEqual(115);
  expect(chat.state.get().runtime?.timeline.some((entry) => entry.kind === 'outgoing')).toBe(true);
  expect(replays.filter((replay) => replay.before !== undefined).every((replay) => replay.detail === 'summary')).toBe(true);
});

test('expanding folded steps fetches their full events and fills the stubs', async () => {
  const tool = (detail: Record<string, unknown>) => ({ turnId: 't', block: { id: 'call-1', category: 'tool', phase: 'completed', turnId: 't' }, toolCallId: 'call-1', ...detail });
  const events = [
    event(1, 'turn.started', { turnId: 't' }),
    event(2, 'message.created', { role: 'user', text: 'list files', turnId: 't' }),
    event(3, 'provider.event', tool({ result: 'file list' })),
    event(4, 'message.delta', { turnId: 't', text: 'Done' }),
    event(5, 'turn.completed', { turnId: 't' }),
  ];
  const { deps, flush, replays } = setup(events, (item) => (item.sequence === 3 ? event(3, 'provider.event', tool({ detailStub: true })) : item));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 5, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  const stub = chat.state.get().runtime?.timeline.find((entry) => entry.category === 'tool');
  expect(stub?.detailStub).toBe(true);
  expect(await chat.hydrate([[stub?.firstSequence ?? 3, stub?.sequence ?? 3]])).toBe(true);
  const filled = chat.state.get().runtime?.timeline.find((entry) => entry.id === stub?.id);
  expect(filled?.detailStub).toBeUndefined();
  expect(filled?.subtitle).toContain('file list');
  // Full detail (the client sends no `detail` for it), from right below the range.
  expect(replays[replays.length - 1]).toEqual({ after: 2, detail: null });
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
  expect(await chat.send('hello', { model: 'gpt', reasoningEffort: 'high' })).toBe('sent');
  await flush();
  expect(created).toEqual(['new1']);
  expect(chat.state.get().conversationId).toBe('new1');
  expect(commands.map((command) => command.type)).toEqual(['conversation.subscribe', 'conversation.prompt']);
  expect(commands[1].payload).toEqual({ conversationId: 'new1', text: 'hello', model: 'gpt', reasoningEffort: 'high' });
});

test('a draft takes its title from the first message, on one line', async () => {
  const { deps, createBodies, titles, flush } = setup([]);
  const chat = new ChatSession('b1', { kind: 'draft', workspaceId: 'w', workspacePath: '/w', scratch: false, provider: 'codex' }, deps);
  chat.open();
  await chat.send('  修复登录页面\n在移动端点击按钮后没有任何反应的问题');
  await flush();
  expect(createBodies).toEqual([{ provider: 'codex', workspace: '/w', title: '修复登录页面 在移动端点击按钮后没有' }]);
  expect(titles).toEqual(['修复登录页面 在移动端点击按钮后没有']);
});

test('a draft sent without text is created untitled', async () => {
  const { deps, createBodies, titles, flush } = setup([]);
  const chat = new ChatSession('b1', { kind: 'draft', workspaceId: 'none', workspacePath: '', scratch: true, provider: 'codex' }, deps);
  chat.open();
  await chat.send('', { content: [{ type: 'localImage', path: '/tmp/a.png' }] });
  await flush();
  expect(createBodies).toEqual([{ provider: 'codex', scratchWorkspace: true }]);
  expect(titles).toEqual(['']);
});

test('an untitled conversation takes its title from the next message sent', async () => {
  const { deps, patches, flush } = setup(finished());
  const titled: string[] = [];
  let untitled = true;
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 2, running: false, readOnly: false }, {
    ...deps,
    untitled: () => untitled,
    onTitled: (_backendId: string, _manifest: ConversationManifest, title: string) => { titled.push(title); untitled = false; },
  });
  chat.open();
  await flush();
  await chat.send('write the release notes');
  await flush();
  await chat.send('and the changelog');
  await flush();
  expect(patches).toEqual([{ path: '/v2/conversations/c1', body: { title: 'write the release' } }]);
  expect(titled).toEqual(['write the release']);
});

test('a prompt carries run modes and attachments, and may have no text', async () => {
  const { deps, commands, flush } = setup(done);
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  const content = [{ type: 'localImage' as const, path: '/tmp/todex/file/u1/a.png' }];
  expect(await chat.send('', { permissionMode: 'auto', workMode: 'plan', content })).toBe('sent');
  expect(commands.find((command) => command.type === 'conversation.prompt')?.payload).toEqual({
    conversationId: 'c1', text: '', permissionMode: 'auto', workMode: 'plan', content,
  });
  expect(await chat.send('  ', {})).toBe('refused');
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
  const { deps, commands, flush } = setup(done);
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  const skills = [{ resourceId: 'r1', name: 'review' }];
  expect(await chat.send('', { skills })).toBe('sent');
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
  const { deps, commands, flush } = setup(finished());
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 2, running: false, readOnly: false }, { ...deps, newItemId: () => 'm1' });
  chat.open();
  await flush();
  chat.syncSchedule({ at: '2030-01-01T09:00:00.000Z' });
  expect(await chat.send('later', { model: 'gpt' })).toBe('sent');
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

test('a scheduled send creates the draft, schedules it and holds the message with its settings', async () => {
  const { deps, commands, created, flush, answers, capabilities } = setup([]);
  capabilities({ backendQueue: true, scheduledConversations: true });
  answers['conversation.schedule'] = (payload) => ({ schedule: payload.at ? { at: payload.at } : null });
  const chat = new ChatSession('b1', { kind: 'draft', workspaceId: 'none', workspacePath: '', scratch: true, provider: 'codex' }, { ...deps, newItemId: () => 'm1' });
  chat.open();
  const at = new Date('2030-05-06T07:08:00.000Z');
  expect(await chat.send('later', { model: 'gpt', permissionMode: 'auto', scheduleAt: at })).toBe('sent');
  await flush();
  expect(created).toEqual(['new1']);
  expect(commands.filter((command) => command.type === 'conversation.schedule' || command.type === 'conversation.queue.add')).toEqual([
    { type: 'conversation.schedule', payload: { conversationId: 'new1', at: at.toISOString() } },
    { type: 'conversation.queue.add', payload: { conversationId: 'new1', itemId: 'm1', text: 'later', model: 'gpt', permissionMode: 'auto' } },
  ]);
  expect(chat.state.get().schedule).toEqual({ at: at.toISOString() });
  // Already scheduled: the time stays and the next message joins the held queue.
  expect(await chat.send('also', { scheduleAt: new Date('2031-01-01T00:00:00.000Z') })).toBe('sent');
  expect(commands.at(-1)?.type).toBe('conversation.queue.add');
  expect(commands.filter((command) => command.type === 'conversation.schedule')).toHaveLength(1);
});

test('a scheduled send needs a backend that can hold it, and a refused message withdraws its schedule', async () => {
  const { deps, commands, flush, answers, capabilities } = setup(finished());
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 2, running: false, readOnly: false, provider: 'codex' }, deps);
  chat.open();
  await flush();
  const at = new Date('2030-05-06T07:08:00.000Z');
  capabilities({ backendQueue: true });
  expect(await chat.send('later', { scheduleAt: at })).toBe('refused');
  expect(chat.state.get().error).toBe(t('sess.scheduleNeedsUpgrade'));
  expect(commands.some((command) => command.type === 'conversation.schedule')).toBe(false);

  capabilities({ backendQueue: true, scheduledConversations: true });
  answers['conversation.schedule'] = (payload) => ({ schedule: payload.at ? { at: payload.at } : null });
  answers['conversation.queue.add'] = () => { throw new Error('queue is full'); };
  expect(await chat.send('later', { scheduleAt: at })).toBe('refused');
  expect(commands.filter((command) => command.type === 'conversation.schedule').map((command) => command.payload.at)).toEqual([at.toISOString(), null]);
  expect(chat.state.get().schedule).toBeNull();
  expect(chat.state.get().error).toBe('queue is full');
});

test('afterPlan is forwarded on prompt and queue, and plan_handoff distinguishes replay from live events', async () => {
  const handoffEvent = event(3, 'provider.event', { provider: 'claude-code', providerMethod: 'plan_handoff', metadata: { model: 'claude-opus-5-5', applied: 'now' } });
  const { deps, commands, flush, live } = setup([...finished(), handoffEvent]);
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
  expect(await chat.send('plan it', { workMode: 'plan', model: 'claude-fable-5-2', afterPlan })).toBe('sent');
  expect(commands.find((command) => command.type === 'conversation.prompt')?.payload).toEqual({
    conversationId: 'c1', text: 'plan it', workMode: 'plan', model: 'claude-fable-5-2', afterPlan,
  });

  chat.syncSchedule({ at: '2030-01-01T09:00:00.000Z' });
  expect(await chat.send('queued plan', { workMode: 'plan', afterPlan })).toBe('sent');
  expect(commands.at(-1)).toEqual({
    type: 'conversation.queue.add', payload: { conversationId: 'c1', itemId: 'm2', text: 'queued plan', workMode: 'plan', afterPlan },
  });
});

test('live events received within one frame are applied in one update', async () => {
  const { deps, live, flush, events } = setup(journal(3));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: true, readOnly: false }, deps);
  chat.open();
  await flush();
  const updates = jest.fn();
  const stop = chat.state.subscribe(updates);
  for (let sequence = 4; sequence <= 13; sequence += 1) {
    events.push(event(sequence, 'message.delta', { text: `${sequence} `, turnId: 't1' }));
    live(events[sequence - 1]);
  }
  expect(updates).not.toHaveBeenCalled();
  await flush();
  stop();
  expect(chat.state.get().runtime?.appliedSequence).toBe(13);
  expect(updates).toHaveBeenCalledTimes(1);
});

/** A cache holding `tail` for c1 (events as the backend sent them; the test journal is plaintext). */
const fakeCache = (tail: ConversationEvent[]) => ({
  read: jest.fn(async () => ({ events: tail.map((item) => ({ ...item })), frames: {} })),
  capture: jest.fn(),
  discard: jest.fn(async () => undefined),
});

test('a cached tail opens the conversation; only what follows it is fetched', async () => {
  const events = journal(250);
  // The tail holds its turn's prompt: nothing below it is needed.
  events[150] = event(151, 'message.created', { role: 'user', text: 'go', turnId: 't1' });
  const { deps, flush, replays } = setup(events);
  const cache = fakeCache(events.slice(150));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 250, running: false, readOnly: false }, { ...deps, cache });
  chat.open();
  await flush();
  expect(cache.read).toHaveBeenCalledWith('b1', 'c1');
  expect(replays.some((replay) => replay.before !== undefined)).toBe(false);
  expect(replays[0]).toEqual({ after: 249, detail: 'summary' });
  expect(cache.discard).not.toHaveBeenCalled();
  expect(chat.state.get().runtime?.appliedSequence).toBe(250);
});

test('a long cached tail shows its newest page first, then the rest joins below on the same window as one pass', async () => {
  // Two turns: t1 at 1–200 (prompt at 2), t2 at 201–300 (prompt at 202).
  const events = [
    event(1, 'turn.started', { turnId: 't1' }),
    event(2, 'message.created', { role: 'user', text: 'first', turnId: 't1' }),
    ...Array.from({ length: 197 }, (_, index) => event(index + 3, 'message.delta', { text: `a${index} `, turnId: 't1' })),
    event(200, 'turn.completed', { turnId: 't1' }),
    event(201, 'turn.started', { turnId: 't2' }),
    event(202, 'message.created', { role: 'user', text: 'second', turnId: 't2' }),
    ...Array.from({ length: 98 }, (_, index) => event(index + 203, 'message.delta', { text: `b${index} `, turnId: 't2' })),
  ];
  const { deps, flush } = setup(events);
  const cache = fakeCache(events);
  const seen: { hasEarlier: boolean; loadingEarlier: boolean; opening: boolean; prompts: string[] }[] = [];
  const prompts = (chat: ChatSession) => (chat.state.get().runtime?.timeline ?? []).filter((entry) => entry.kind === 'outgoing').map((entry) => entry.subtitle);
  const chat: ChatSession = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 300, running: false, readOnly: false }, {
    ...deps,
    cache,
    // The turn the first rows get before the older part is decrypted.
    yieldTurn: async () => {
      const state = chat.state.get();
      seen.push({ hasEarlier: state.hasEarlier, loadingEarlier: state.loadingEarlier, opening: state.opening, prompts: prompts(chat) });
    },
  });
  chat.open();
  await flush();
  expect(seen[0]).toEqual({ hasEarlier: true, loadingEarlier: true, opening: false, prompts: ['second'] });
  const state = chat.state.get();
  expect(prompts(chat)).toEqual(['second', 'first']);
  expect(state.hasEarlier).toBe(false);
  expect(state.loadingEarlier).toBe(false);
  expect(state.runtime?.appliedSequence).toBe(300);
});

test('a cached tail the journal disagrees with is dropped and the window opens from the journal', async () => {
  const events = journal(250);
  const { deps, flush, replays } = setup(events);
  const cache = fakeCache([...events.slice(150, 249), { ...events[249], eventId: 'other' }]);
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 250, running: false, readOnly: false }, { ...deps, cache });
  chat.open();
  await flush();
  expect(cache.discard).toHaveBeenCalledWith('b1', 'c1');
  expect(replays.some((replay) => replay.before === 250)).toBe(true);
  expect(chat.state.get().runtime?.appliedSequence).toBe(250);
});

test('a cached tail far behind the journal is not used', async () => {
  const events = journal(2400);
  const { deps, flush, replays } = setup(events);
  const cache = fakeCache(events.slice(0, 100));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 2400, running: false, readOnly: false }, { ...deps, cache });
  chat.open();
  await flush();
  expect(replays[0]).toEqual({ before: 2400, detail: 'summary' });
  expect(chat.state.get().runtime?.appliedSequence).toBe(2400);
});

test('history pages and live events are handed to the cache as received', async () => {
  const events = journal(3);
  const { deps, live, flush } = setup(events);
  const cache = { read: jest.fn(async () => null), capture: jest.fn(), discard: jest.fn(async () => undefined) };
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: true, readOnly: false }, { ...deps, cache });
  chat.open();
  await flush();
  expect(cache.capture).toHaveBeenCalledWith('b1', 'c1', expect.arrayContaining([expect.objectContaining({ sequence: 1 })]), undefined, { start: true });
  events.push(event(4, 'message.delta', { text: 'x', turnId: 't1' }));
  live(events[3]);
  await flush();
  expect(cache.capture).toHaveBeenLastCalledWith('b1', 'c1', [expect.objectContaining({ sequence: 4 })], undefined);
});

test('a cached tail that starts inside a turn pages back to its prompt once online', async () => {
  const events = [event(1, 'message.created', { role: 'user', text: 'go', turnId: 't1' }), ...journal(250).slice(1)];
  const { deps, flush, replays } = setup(events);
  const cache = fakeCache(events.slice(150));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 250, running: false, readOnly: false }, { ...deps, cache });
  chat.open();
  await flush();
  expect(replays[0]).toEqual({ after: 249, detail: 'summary' });
  expect(replays.some((replay) => replay.before === 150)).toBe(true);
  expect(chat.state.get().hasEarlier).toBe(false);
});

const QUEUED = { items: [{ id: 'q1', text: 'next', status: 'queued', queuedAt: '2026-10-01T00:00:00Z', contentCount: 0, skills: [] }], paused: false };

test('the follow-up queue is read after opening and after every resubscribe', async () => {
  const { deps, commands, flush, answers, capabilities, reconnect } = setup(journal(3));
  capabilities({ backendQueue: true });
  answers['conversation.queue.list'] = () => ({ conversationId: 'c1', queue: QUEUED });
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: false, readOnly: false, provider: 'codex' }, deps);
  chat.open();
  await flush();
  expect(commands.filter((command) => command.type === 'conversation.queue.list')).toEqual([{ type: 'conversation.queue.list', payload: { conversationId: 'c1' } }]);
  expect(chat.state.get().runtime?.followUps.items.map((item) => item.text)).toEqual(['next']);
  // A reconnect subscribes again, and reads the queue again.
  answers['conversation.queue.list'] = () => ({ conversationId: 'c1', queue: { items: [], paused: false } });
  reconnect();
  await flush();
  expect(commands.filter((command) => command.type === 'conversation.subscribe')).toHaveLength(2);
  expect(commands.filter((command) => command.type === 'conversation.queue.list')).toHaveLength(2);
  expect(chat.state.get().runtime?.followUps.items).toEqual([]);
});

test('an agent without the backend queue is not asked for it', async () => {
  const { deps, commands, flush } = setup(journal(3));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: false, readOnly: false, provider: 'codex' }, deps);
  chat.open();
  await flush();
  expect(commands.some((command) => command.type === 'conversation.queue.list')).toBe(false);
});

const done = [event(1, 'turn.started', { turnId: 't1' }), event(2, 'message.delta', { text: 'ok', turnId: 't1' }), event(3, 'turn.completed', { turnId: 't1' })];
const open = (deps: ChatDeps, lastSequence: number) => {
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence, running: false, readOnly: false, provider: 'codex' }, { ...deps, newItemId: () => 'm1' });
  chat.open();
  return chat;
};

test('a message sent while the agent works joins the backend queue instead of a prompt', async () => {
  const { deps, commands, flush, capabilities } = setup(journal(3));
  capabilities({ backendQueue: true });
  const chat = open(deps, 3);
  await flush();
  expect(chat.state.get().runtime?.status).toBe('running');
  expect(await chat.send('next', { model: 'm' })).toBe('sent');
  const sent = commands.filter((command) => command.type === 'conversation.queue.add' || command.type === 'conversation.prompt');
  expect(sent).toEqual([{ type: 'conversation.queue.add', payload: { conversationId: 'c1', text: 'next', model: 'm', itemId: 'm1' } }]);
});

test('a side chat\'s live transcript rides on direct and queued prompts and is reported once accepted', async () => {
  const { deps, commands, flush, capabilities, answers } = setup(journal(3));
  capabilities({ backendQueue: true });
  const extras = [{ type: 'text' as const, text: 'Live transcript' }, { type: 'file' as const, path: '/tmp/todex/file/u1/Main (live).md', name: 'Main (live).md' }];
  const accepted: string[] = [];
  const chat = open({
    ...deps,
    promptExtras: async (_backendId, conversationId) => (conversationId === 'c1' ? extras : []),
    onPromptAccepted: (_backendId, conversationId, sent) => { accepted.push(`${conversationId}:${sent.length}`); },
  }, 3);
  await flush();
  // Running: the message joins the queue, with the transcript after the composer's own content.
  const image = { type: 'localImage' as const, path: '/tmp/a.png' };
  expect(await chat.send('next', { content: [image] })).toBe('sent');
  expect(commands.find((command) => command.type === 'conversation.queue.add')?.payload.content).toEqual([image, ...extras]);
  expect(accepted).toEqual(['c1:2']);
  // A refused message is not reported.
  answers['conversation.queue.add'] = () => { throw new ProtocolCommandError('busy', 'rejected', 'r1', 'BUSY'); };
  expect(await chat.send('again')).toBe('refused');
  expect(accepted).toEqual(['c1:2']);
});

test('a transcript that cannot be read fails the send after the draft became a conversation', async () => {
  const { deps, commands, created, flush } = setup([]);
  const chat = new ChatSession('b1', { kind: 'draft', workspaceId: 'w', workspacePath: '/w', scratch: false, provider: 'codex' }, {
    ...deps,
    promptExtras: async () => { throw new Error('offline'); },
  });
  chat.open();
  expect(await chat.send('hello')).toBe('refused');
  await flush();
  expect(created).toEqual(['new1']);
  expect(chat.state.get().error).toBe(t('sideChat.transcriptSyncFailed', { error: 'offline' }));
  expect(commands.some((command) => command.type === 'conversation.prompt')).toBe(false);
});

test('closing a chat keeps the subscription while another chat here shows the conversation', async () => {
  const { deps, commands, flush } = setup(done);
  // Its own backend id: other tests leave their chats open.
  const target = { kind: 'conversation' as const, conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: false, readOnly: false, provider: 'codex' as const };
  const first = new ChatSession('b-shared', target, deps);
  const second = new ChatSession('b-shared', target, deps);
  first.open();
  second.open();
  await flush();
  first.close();
  expect(commands.filter((command) => command.type === 'conversation.unsubscribe')).toEqual([]);
  second.close();
  expect(commands.filter((command) => command.type === 'conversation.unsubscribe')).toEqual([{ type: 'conversation.unsubscribe', payload: { conversationId: 'c1' } }]);
});

test('a refused queue keeps the message; an old backend asks for an upgrade without sending', async () => {
  const { deps, commands, flush, capabilities, answers } = setup(journal(3));
  capabilities({ backendQueue: true });
  answers['conversation.queue.add'] = () => { throw new ProtocolCommandError('full', 'rejected', 'r1', 'RESOURCE_EXHAUSTED'); };
  const chat = open(deps, 3);
  await flush();
  expect(await chat.send('next')).toBe('refused');
  expect(chat.state.get().error).toBe('full');

  capabilities({ backendQueue: false });
  const before = commands.length;
  expect(await chat.send('again')).toBe('refused');
  expect(chat.state.get().error).toBe(t('sess.queueNeedsUpgrade'));
  expect(commands.length).toBe(before);
});

test('an idle conversation waiting out a usage limit queues and says when it sends', async () => {
  const { deps, commands, flush, capabilities, answers } = setup(done);
  capabilities({ backendQueue: true });
  answers['conversation.queue.list'] = () => ({ queue: { items: [{ id: 'rate-limit-continue-1', text: '' }], paused: true, pauseReason: 'rate_limited', resumeAt: '2026-10-01T05:00:00Z' } });
  answers['conversation.queue.add'] = () => ({ status: 'queued' });
  const chat = open(deps, 3);
  await flush();
  expect(chat.state.get().runtime?.status).not.toBe('running');
  expect(await chat.send('later')).toBe('sent');
  expect(commands.some((command) => command.type === 'conversation.queue.add')).toBe(true);
  expect(commands.some((command) => command.type === 'conversation.prompt')).toBe(false);
  expect(chat.state.get().notice?.title).toBe(t('sess.sessionLimitQueued'));
});

test('queue edits adopt the snapshot the backend returns', async () => {
  const { deps, commands, flush, capabilities, answers } = setup(done);
  capabilities({ backendQueue: true });
  answers['conversation.queue.list'] = () => ({ queue: QUEUED });
  answers['conversation.queue.remove'] = () => ({ queue: { items: [], paused: false } });
  const chat = open(deps, 3);
  await flush();
  expect(chat.state.get().runtime?.followUps.items).toHaveLength(1);
  expect(await chat.editQueue('remove', 'q1')).toBe(true);
  expect(commands[commands.length - 1]).toEqual({ type: 'conversation.queue.remove', payload: { conversationId: 'c1', itemId: 'q1' } });
  expect(chat.state.get().runtime?.followUps.items).toEqual([]);
});

test('compaction is a control action, refused while busy, for private conversations and with instructions the agent ignores', async () => {
  const { deps, commands, flush, capabilities } = setup(done);
  capabilities({ controlActions: ['cancel', 'compact'] });
  const chat = open(deps, 3);
  await flush();
  expect(await chat.compact('keep the plan', false)).toBe(false);
  expect(chat.state.get().error).toBe(t('sess.compactNoInstructions'));
  expect(await chat.compact('', true)).toBe(false);
  expect(chat.state.get().error).toBe(t('private.compactRefused'));
  expect(await chat.compact('', false)).toBe(true);
  expect(commands.filter((command) => command.type === 'conversation.compact')).toEqual([{ type: 'conversation.compact', payload: { conversationId: 'c1' } }]);
  capabilities({ controlActions: ['compact'], compactInstructions: true });
  expect(await chat.compact('keep the plan', false)).toBe(true);
  expect(commands.at(-1)).toEqual({ type: 'conversation.compact', payload: { conversationId: 'c1', instructions: 'keep the plan' } });
  capabilities({ controlActions: ['cancel'] });
  expect(await chat.compact('', false)).toBe(false);
  expect(chat.state.get().error).toBe(t('sess.operationUnsupported'));
});

test('resume is a control action, refused where the agent has none', async () => {
  const { deps, commands, flush, capabilities } = setup(done);
  capabilities({ controlActions: ['cancel'] });
  const chat = open(deps, 3);
  await flush();
  expect(await chat.resume()).toBe(false);
  expect(chat.state.get().error).toBe(t('sess.resumeNeedsMessage'));
  capabilities({ controlActions: ['resume'] });
  expect(await chat.resume()).toBe(true);
  expect(commands.filter((command) => command.type === 'conversation.resume')).toEqual([{ type: 'conversation.resume', payload: { conversationId: 'c1' } }]);
});

test('compaction waits for the running turn', async () => {
  const { deps, commands, flush, capabilities } = setup(journal(3));
  capabilities({ controlActions: ['compact'] });
  const chat = open(deps, 3);
  await flush();
  expect(await chat.compact('', false)).toBe(false);
  expect(chat.state.get().error).toBe(t('sess.compactWait'));
  expect(commands.some((command) => command.type === 'conversation.compact')).toBe(false);
});

const failed = (userPayload: Record<string, unknown>) => [
  event(1, 'conversation.created', {}),
  event(2, 'message.created', { role: 'user', turnId: 't1', text: 'build it', ...userPayload }),
  event(3, 'turn.started', { turnId: 't1' }),
  event(4, 'turn.failed', { turnId: 't1', message: 'boom' }),
];
/** Summary pages leave out the retry request, as the backend does. */
const withoutRequest = (item: ConversationEvent): ConversationEvent => {
  const payload = item.payload;
  if (!payload || typeof payload !== 'object' || !('retryRequest' in payload)) return item;
  const { retryRequest: _dropped, ...rest } = payload;
  return { ...item, payload: rest };
};

test('retry on a plain backend names only the conversation', async () => {
  const { deps, commands, flush, capabilities } = setup(failed({}));
  capabilities({ controlActions: ['cancel', 'retry'] });
  const chat = open(deps, 4);
  await flush();
  expect(await chat.retry()).toBe(true);
  expect(commands.filter((command) => command.type === 'conversation.retry')).toEqual([{ type: 'conversation.retry', payload: { conversationId: 'c1' } }]);
});

test('retry on an encrypted backend carries the original request read in full detail', async () => {
  const content = [{ type: 'localImage', path: '/u/a.png' }];
  const { deps, commands, flush, capabilities, replays } = setup(failed({ retryRequest: { text: 'build it', content } }), withoutRequest);
  capabilities({ controlActions: ['retry'] });
  const chat = open({ ...deps, encrypted: () => true }, 4);
  await flush();
  expect(await chat.retry()).toBe(true);
  // The user message alone (sequence 2), at full detail: the journal's default, no `detail` parameter.
  expect(replays).toContainEqual({ after: 1, detail: null });
  expect(commands.find((command) => command.type === 'conversation.retry')?.payload).toEqual({ conversationId: 'c1', text: 'build it', content });
});

test('an encrypted message from before retry requests goes back as its decrypted text', async () => {
  const { deps, commands, flush, capabilities } = setup(failed({}));
  capabilities({ controlActions: ['retry'] });
  const chat = open({ ...deps, encrypted: () => true }, 4);
  await flush();
  expect(await chat.retry()).toBe(true);
  expect(commands.find((command) => command.type === 'conversation.retry')?.payload).toEqual({ conversationId: 'c1', prompt: 'build it' });
});

test('retry is refused where the agent has none, and when the message cannot be read here', async () => {
  const { deps, commands, flush, capabilities } = setup(failed({ text: '' }));
  capabilities({ controlActions: ['cancel'] });
  const chat = open({ ...deps, encrypted: () => true }, 4);
  await flush();
  expect(await chat.retry()).toBe(false);
  expect(chat.state.get().error).toBe(t('sess.operationUnsupported'));
  capabilities({ controlActions: ['retry'] });
  expect(await chat.retry()).toBe(false);
  expect(chat.state.get().error).toBe(t('history.retryNeedsPrompt'));
  expect(commands.some((command) => command.type === 'conversation.retry')).toBe(false);
});

test('stopping background tasks catches up with the journal when nothing was left to stop', async () => {
  const { deps, commands, flush, answers, replays } = setup(done);
  answers['conversation.backgroundTasks.stop'] = () => ({ stoppedTaskIds: [] });
  const chat = open(deps, 3);
  await flush();
  const before = replays.length;
  expect(await chat.stopBackgroundTasks()).toBe(true);
  await flush();
  expect(commands.at(-1)).toEqual({ type: 'conversation.backgroundTasks.stop', payload: { conversationId: 'c1' } });
  expect(replays.length).toBeGreaterThan(before);
  answers['conversation.backgroundTasks.stop'] = () => { throw new ProtocolCommandError('busy', 'rejected', 'r2', 'CONFLICT'); };
  expect(await chat.stopBackgroundTasks()).toBe(false);
  expect(chat.state.get().error).toBe(`${t('sess.backgroundStopFailed')}: busy`);
});

describe('Pi extension effects', () => {
  const ready = event(4, 'provider.runtime', { provider: 'pi', runtimeId: 'r1', status: 'ready' });
  const notify = (sequence: number) => event(sequence, 'extension.ui', { runtimeId: 'r1', method: 'notify', message: 'indexed', notifyType: 'warning' });
  const editor = (sequence: number, text: string) => event(sequence, 'extension.ui', { runtimeId: 'r1', method: 'setEditorText', text });

  test('live notices and editor text take effect once; replayed ones only fill the panel', async () => {
    const { deps, live, replayed, flush } = setup([...done, ready, notify(5), editor(6, 'old')]);
    const notices: string[] = [];
    const chat = open({ ...deps, onExtensionNotice: (_backendId, conversationId, notice) => notices.push(`${conversationId}:${notice.message}`) }, 6);
    await flush();
    // Replayed from the journal: in the log, but no toast and no draft offer.
    expect(chat.state.get().runtime?.extensionUi.notices).toHaveLength(1);
    expect(notices).toEqual([]);
    expect(chat.state.get().editorRequest).toBeNull();
    replayed(notify(7));
    await flush();
    expect(chat.state.get().runtime?.extensionUi.notices).toHaveLength(2);
    expect(notices).toEqual([]);
    live(notify(8));
    live(editor(9, 'next'));
    await flush();
    expect(notices).toEqual(['c1:indexed']);
    expect(chat.state.get().editorRequest).toMatchObject({ eventId: 'e9', runtimeId: 'r1', text: 'next' });
    // The same event again does nothing more.
    live(notify(8));
    await flush();
    expect(notices).toHaveLength(1);
    const request = chat.state.get().editorRequest;
    if (!request) throw new Error('no request');
    expect(chat.settleEditorRequest(request, true)).toBe('next');
    expect(chat.state.get().editorRequest).toBeNull();
    // Settled already: nothing to apply.
    expect(chat.settleEditorRequest(request, true)).toBeNull();
  });

  test('a newer request or a stopped run withdraws the offered draft', async () => {
    const { deps, live, flush } = setup([...done, ready]);
    const chat = open(deps, 4);
    await flush();
    live(editor(5, 'first'));
    await flush();
    const first = chat.state.get().editorRequest;
    if (!first) throw new Error('no request');
    live(editor(6, 'second'));
    await flush();
    expect(chat.state.get().editorRequest?.text).toBe('second');
    expect(chat.settleEditorRequest(first, true)).toBeNull();
    live(event(7, 'provider.runtime', { provider: 'pi', runtimeId: 'r1', status: 'stopped', reason: 'user_closed' }));
    await flush();
    expect(chat.state.get().editorRequest).toBeNull();
    expect(chat.state.get().runtime?.providerRuntime).toMatchObject({ status: 'stopped', reason: 'user_closed' });
  });

  test('stopping the background run sends conversation.runtime.stop and catches up', async () => {
    const { deps, commands, flush, answers, replays } = setup([...done, ready]);
    const chat = open(deps, 4);
    await flush();
    const before = replays.length;
    expect(await chat.stopRuntime()).toBe(true);
    await flush();
    expect(commands.at(-1)).toEqual({ type: 'conversation.runtime.stop', payload: { conversationId: 'c1' } });
    expect(replays.length).toBeGreaterThan(before);
    expect(chat.state.get().stoppingRuntime).toBe(false);
    answers['conversation.runtime.stop'] = () => { throw new ProtocolCommandError('gone', 'rejected', 'r3', 'NOT_FOUND'); };
    expect(await chat.stopRuntime()).toBe(false);
    expect(chat.state.get().error).toBe(`${t('sess.piStopFailed')}: gone`);
  });
});

test('goal actions go to the agent that has goals, the objective only with set', async () => {
  const { deps, commands, flush, capabilities } = setup(done);
  capabilities({ controlActions: ['goal'] });
  const chat = open(deps, 3);
  await flush();
  expect(await chat.goal('set', 'ship it')).toBe(true);
  expect(await chat.goal('pause')).toBe(true);
  expect(commands.filter((command) => command.type === 'conversation.goal').map((command) => command.payload)).toEqual([
    { conversationId: 'c1', action: 'set', objective: 'ship it' },
    { conversationId: 'c1', action: 'pause' },
  ]);
  capabilities({ controlActions: ['cancel'] });
  expect(await chat.goal('clear')).toBe(false);
  expect(chat.state.get().error).toBe(t('sess.goalUnsupported'));
});

/** A promise held until `release()`. */
function gate() {
  let release = () => undefined as void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  return { held, release: () => release() };
}

test('a history page that arrives after the chat closed is neither applied, cached nor decrypted', async () => {
  const page = gate();
  const { deps, flush } = setup(journal(20), undefined, () => page.held);
  const cache = { read: jest.fn(async () => null), capture: jest.fn(), discard: jest.fn(async () => undefined) };
  const decryptor = jest.fn(deps.decryptor);
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 20, running: false, readOnly: false }, { ...deps, cache, decryptor });
  chat.open();
  await flush();
  chat.close();
  page.release();
  await flush();
  expect(chat.state.get().runtime).toBeNull();
  expect(chat.state.get().error).toBe('');
  expect(cache.capture).not.toHaveBeenCalled();
  expect(decryptor).not.toHaveBeenCalled();
});

test('opened again after a close, the first open\'s late page is dropped', async () => {
  const first = gate();
  let pages = 0;
  const { deps, flush } = setup(journal(20), undefined, () => (pages++ === 0 ? first.held : Promise.resolve()));
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 20, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  chat.close();
  chat.open();
  await flush();
  const runtime = chat.state.get().runtime;
  expect(runtime?.appliedSequence).toBe(20);
  first.release();
  await flush();
  expect(chat.state.get().runtime).toBe(runtime);
  expect(chat.state.get().opening).toBe(false);
});

test('a retry still reading its message back when the chat closes is not sent', async () => {
  const content = [{ type: 'localImage', path: '/u/a.png' }];
  const page = gate();
  let holding = false;
  const { deps, commands, flush, capabilities } = setup(failed({ retryRequest: { text: 'build it', content } }), withoutRequest, () => (holding ? page.held : Promise.resolve()));
  capabilities({ controlActions: ['retry'] });
  const chat = open({ ...deps, encrypted: () => true }, 4);
  await flush();
  holding = true;
  const retried = chat.retry();
  await flush();
  chat.close();
  page.release();
  expect(await retried).toBe(false);
  // Neither the full request nor the bare prompt (which the backend would refuse with CONFLICT).
  expect(commands.some((command) => command.type === 'conversation.retry')).toBe(false);
});

test('a retry whose message the journal no longer returns says so instead of sending the bare prompt', async () => {
  const { deps, commands, flush, capabilities, events } = setup(failed({ retryRequest: { text: 'build it', content: [] } }), withoutRequest);
  capabilities({ controlActions: ['retry'] });
  const chat = open({ ...deps, encrypted: () => true }, 4);
  await flush();
  events.splice(1, 1);
  expect(await chat.retry()).toBe(false);
  expect(chat.state.get().error).toBe(t('history.retryReadFailed'));
  expect(commands.some((command) => command.type === 'conversation.retry')).toBe(false);
});

test('offline, a chat closed while its cache was read opens from the cache when opened again', async () => {
  const events = [event(1, 'message.created', { role: 'user', text: 'go', turnId: 't1' }), ...journal(20).slice(1)];
  const { deps, flush } = setup(events);
  const link = deps.links.link();
  const offline: LinkHandle = { ...link, api: () => null };
  const firstRead = gate();
  let reads = 0;
  const cache = {
    read: jest.fn(async () => {
      if (reads++ === 0) await firstRead.held;
      return { events: events.map((item) => ({ ...item })), frames: {} };
    }),
    capture: jest.fn(),
    discard: jest.fn(async () => undefined),
  };
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 20, running: false, readOnly: false }, { ...deps, links: { ...deps.links, link: () => offline }, cache });
  chat.open();
  await flush();
  chat.close();
  chat.open();
  await flush();
  expect(cache.read).toHaveBeenCalledTimes(2);
  const runtime = chat.state.get().runtime;
  expect(runtime?.appliedSequence).toBe(20);
  expect(chat.state.get().opening).toBe(false);
  // The first open's read, answered late, changes nothing.
  firstRead.release();
  await flush();
  expect(chat.state.get().runtime).toBe(runtime);
});

describe('state below the window', () => {
  // 250 events: an agent call's dialog at 80 that outlives its turn, a goal
  // at 90, and the newest turn from 151 (the window: 151–250).
  const history = () => {
    const events = journal(250);
    events[79] = event(80, 'permission.requested', { turnId: 't1', permissionId: 'perm_ssh', lifetime: 'call', options: [{ id: 'allow', kind: 'allow_once', name: 'Allow' }] });
    events[89] = event(90, 'goal.updated', { goal: { objective: 'ship it', status: 'active' } });
    events[149] = event(150, 'turn.completed', { turnId: 't1' });
    events[150] = event(151, 'turn.started', { turnId: 't2' });
    events[151] = event(152, 'message.created', { role: 'user', text: 'next', turnId: 't2' });
    for (let index = 152; index < 250; index += 1) events[index] = event(index + 1, 'message.delta', { text: `${index} `, turnId: 't2' });
    return events;
  };
  const controlState = { pendingPermissions: [{ permissionId: 'perm_ssh', sequence: 80, answerable: true }], goalSequence: 90 };
  const open = (deps: ChatDeps) => {
    const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 250, running: true, readOnly: false }, deps);
    chat.open();
    return chat;
  };

  test('a dialog still waiting and the goal are read back and adopted, nothing else', async () => {
    const { deps, flush, answers, replays, live } = setup(history());
    answers['conversation.subscribe'] = () => ({ subscribed: true, hasMore: false, ...controlState });
    const chat = open(deps);
    await flush();
    const runtime = chat.state.get().runtime;
    expect(runtime?.pendingPermissions.map((permission) => permission.id)).toEqual(['perm_ssh']);
    expect(runtime?.goal?.objective).toBe('ship it');
    // Read back one by one; nothing below the window became a row.
    expect(replays).toContainEqual({ after: 79, detail: 'summary' });
    expect(replays).toContainEqual({ after: 89, detail: null });
    expect(runtime?.timeline.every((entry) => entry.sequence === undefined || entry.sequence > 150)).toBe(true);
    // The answer arrives live and removes it.
    live(event(251, 'permission.resolved', { permissionId: 'perm_ssh' }));
    await flush();
    expect(chat.state.get().runtime?.pendingPermissions).toEqual([]);
  });

  test('a dialog answered while it was read back, or that cannot be answered, stays out', async () => {
    const gateRead = gate();
    let holding = false;
    const { deps, flush, answers, live } = setup(history(), undefined, () => (holding ? gateRead.held : Promise.resolve()));
    answers['conversation.subscribe'] = () => {
      holding = true;
      return { subscribed: true, hasMore: false, pendingPermissions: [...controlState.pendingPermissions, { permissionId: 'perm_fork', sequence: 70, answerable: false }] };
    };
    const chat = open(deps);
    await flush();
    live(event(251, 'permission.resolved', { permissionId: 'perm_ssh' }));
    await flush();
    gateRead.release();
    await flush();
    expect(chat.state.get().runtime?.pendingPermissions).toEqual([]);
  });

  test('an older backend reports nothing and nothing is read back', async () => {
    const { deps, flush, replays } = setup(history());
    const chat = open(deps);
    await flush();
    expect(chat.state.get().runtime?.pendingPermissions).toEqual([]);
    expect(chat.state.get().runtime?.goal).toBeNull();
    expect(replays.some((replay) => replay.after === 79 || replay.after === 89)).toBe(false);
  });
});

/** Test journals are plaintext: `sealed` wraps a payload as if encrypted, `opened` is the decryptor's way back. */
const sealed = (item: ConversationEvent): ConversationEvent => ({ ...item, payload: { $enc: { v: 1 }, plain: item.payload } });
const opened = (payload: unknown): unknown => (payload && typeof payload === 'object' && 'plain' in payload ? payload.plain : payload);

describe('a page of ciphertext', () => {
  let clock = 0;
  beforeEach(() => {
    // Every reading of the clock is 20 ms later: each slice runs past its budget.
    jest.spyOn(performance, 'now').mockImplementation(() => (clock += 20));
  });
  afterEach(() => jest.restoreAllMocks());

  const open = (onYield: (chat: ChatSession) => void) => {
    const { deps, flush } = setup(journal(100).map(sealed));
    let slices = 0;
    let prefetches = 0;
    const decryptor: Pick<HistoryDecryptor, 'decryptEvents' | 'prefetchKeys'> = {
      prefetchKeys: async () => { prefetches += 1; },
      decryptEvents: async (wire) => {
        slices += 1;
        return wire.map((item) => ({ ...item, payload: opened(item.payload) }));
      },
    };
    const chat: ChatSession = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 100, running: false, readOnly: false }, {
      ...deps,
      decryptor: async () => decryptor,
      yieldTurn: async () => onYield(chat),
    });
    chat.open();
    return { chat, flush, slices: () => slices, prefetches: () => prefetches };
  };

  test('is decrypted in slices that give the JS thread back between them', async () => {
    let yields = 0;
    const { chat, flush, slices, prefetches } = open(() => { yields += 1; });
    await flush();
    // 100 events in slices of 24, their keys fetched once for the page.
    expect(prefetches()).toBe(1);
    expect(slices()).toBe(5);
    expect(yields).toBe(4);
    expect(chat.state.get().runtime?.appliedSequence).toBe(100);
    expect(chat.state.get().runtime?.timeline.some((entry) => entry.subtitle?.includes('0 '))).toBe(true);
  });

  test('stops decrypting once the chat closes', async () => {
    let yields = 0;
    const { chat, flush, slices } = open((session) => {
      yields += 1;
      if (yields === 2) session.close();
    });
    await flush();
    expect(slices()).toBe(2);
    expect(chat.state.get().runtime).toBeNull();
  });
});

test('a Claude Code region block is explained once instead of shown as an error', async () => {
  const { deps, live, flush, answers } = setup(done);
  const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: false, readOnly: false }, deps);
  chat.open();
  await flush();
  answers['conversation.prompt'] = () => {
    throw new ProtocolCommandError('[CLAUDE_REGION_UNSUPPORTED] Claude Code is not available in the detected region (RU)', 'rejected', 'r1', 'CLAUDE_REGION_UNSUPPORTED');
  };
  expect(await chat.send('hello')).toBe('refused');
  expect(chat.state.get().error).toBe('');
  expect(chat.state.get().regionBlock).toEqual({ kind: 'unsupported', region: 'RU' });
  chat.dismissRegionBlock();

  // A started turn that fails on the preflight explains it once, however often the event arrives.
  const failed = event(4, 'turn.failed', { turnId: 't2', code: 'CLAUDE_REGION_UNVERIFIED', message: 'unverified' });
  live(failed);
  await flush();
  expect(chat.state.get().regionBlock).toEqual({ kind: 'unverified' });
  chat.dismissRegionBlock();
  live(failed);
  await flush();
  expect(chat.state.get().regionBlock).toBeNull();
  chat.close();
});

describe('workspace checkpoints', () => {
  const turn = (id: string, at: number) => [
    event(at, 'turn.started', { turnId: id }),
    event(at + 1, 'message.created', { role: 'user', text: `task ${id}`, turnId: id }),
    event(at + 2, 'turn.completed', { turnId: id }),
  ];
  const checkpoints = { conversationId: 'c1', checkpoints: [
    { checkpointId: 'base', kind: 'base', createdAt: '', skippedCount: 0 },
    { checkpointId: 't1', kind: 'turn', turnId: 't1', createdAt: '', skippedCount: 0 },
  ] };
  const versioned = (setupResult: ReturnType<typeof setup>, checkpointsFlag?: number) => setupResult.status.set((current) => ({
    ...current,
    version: { name: 'todex-agentd', version: '1', deployment: 'host', pathMappings: [], ...(checkpointsFlag ? { checkpoints: checkpointsFlag } : {}) },
  }));
  const open = (deps: ChatDeps) => new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 3, running: false, readOnly: false }, deps);

  test('lists the turns with a checkpoint once subscribed, and again after a checkpoint event', async () => {
    const setupResult = setup(turn('t1', 1));
    const { deps, routes, live, flush } = setupResult;
    versioned(setupResult, 1);
    let reads = 0;
    routes['/v2/conversations/c1/checkpoints'] = () => {
      reads += 1;
      return reads === 1 ? checkpoints : { ...checkpoints, checkpoints: [...checkpoints.checkpoints, { checkpointId: 't2', kind: 'turn', turnId: 't2', createdAt: '', skippedCount: 0 }] };
    };
    const chat = open(deps);
    chat.open();
    await flush();
    expect(chat.checkpointTurns.get()).toEqual(['t1']);
    live(event(4, 'checkpoint.created', { turnId: 't2', checkpointId: 't2', skippedCount: 0 }));
    await flush();
    expect(chat.checkpointTurns.get()).toEqual(['t1', 't2']);
    chat.close();
  });

  test('asks nothing of a backend without checkpoints or for a private conversation', async () => {
    for (const [flag, isPrivate] of [[undefined, false], [1, true]] as const) {
      const setupResult = setup(turn('t1', 1));
      versioned(setupResult, flag);
      let reads = 0;
      setupResult.routes['/v2/conversations/c1/checkpoints'] = () => { reads += 1; return checkpoints; };
      const chat = open({ ...setupResult.deps, isPrivate: () => isPrivate });
      chat.open();
      await setupResult.flush();
      expect(reads).toBe(0);
      expect(chat.checkpointsAvailable()).toBe(false);
      chat.close();
    }
  });

  test('rolls back with the chosen mode, refreshes in place, and reports a lost answer as unknown', async () => {
    const setupResult = setup(turn('t1', 1));
    const { deps, routes, answers, commands, flush } = setupResult;
    versioned(setupResult, 1);
    let reads = 0;
    routes['/v2/conversations/c1/checkpoints'] = () => { reads += 1; return checkpoints; };
    routes['/v2/conversations/c1/checkpoints/t1/preview'] = () => ({ checkpointId: 't1', changes: [{ path: 'a.ts', change: 'modify' }], totalChanges: 1, skipped: [], skippedCount: 0 });
    const chat = open(deps);
    chat.open();
    await flush();
    expect((await chat.previewCheckpoint('t1')).changes).toEqual([{ path: 'a.ts', change: 'modify' }]);

    answers['conversation.rollback'] = (payload) => ({ conversationId: 'c1', mode: payload.mode, checkpointId: payload.checkpointId, undoCheckpointId: 'u1', changedFiles: 2 });
    const before = reads;
    expect(await chat.rollback('t1', 'filesOnly')).toEqual({ conversationId: 'c1', mode: 'filesOnly', checkpointId: 't1', undoCheckpointId: 'u1', changedFiles: 2 });
    expect(commands.find((command) => command.type === 'conversation.rollback')?.payload).toEqual({ conversationId: 'c1', checkpointId: 't1', mode: 'filesOnly' });
    await flush();
    expect(reads).toBe(before + 1);

    // A fork continues elsewhere: this conversation's checkpoints stay as they are.
    answers['conversation.rollback'] = () => ({ conversationId: 'c2', forkedFrom: 'c1', mode: 'fork', checkpointId: 't1', undoCheckpointId: 'u2', changedFiles: 1 });
    expect((await chat.rollback('t1', 'fork'))?.forkedFrom).toBe('c1');
    await flush();
    expect(reads).toBe(before + 1);

    answers['conversation.rollback'] = () => { throw new ProtocolCommandError('timed out', 'unknown', 'r1'); };
    expect(await chat.rollback('t1', 'filesOnly')).toBeNull();
    expect(chat.state.get().error).toBe(t('chat.rollbackUnknown'));
    chat.close();
  });

  test('refuses to roll back while the conversation runs', async () => {
    const setupResult = setup(journal(5));
    versioned(setupResult, 1);
    setupResult.routes['/v2/conversations/c1/checkpoints'] = () => checkpoints;
    const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 5, running: true, readOnly: false }, setupResult.deps);
    chat.open();
    await setupResult.flush();
    expect(await chat.rollback('t1', 'filesOnly')).toBeNull();
    expect(chat.state.get().error).toBe(t('chat.rollbackBlockedRunning'));
    expect(setupResult.commands.some((command) => command.type === 'conversation.rollback')).toBe(false);
    chat.close();
  });
});

describe('turn navigator', () => {
  const prompt = (sequence: number, text: string) => event(sequence, 'message.created', { role: 'user', text, turnId: `t${sequence}` });
  /** Prompts at 100, 400, 700 and 950 in a 1,000-event journal of deltas. */
  const journalWithPrompts = () => {
    const events = journal(1000);
    for (const [sequence, text] of [[100, 'one'], [400, 'two'], [700, 'three'], [950, 'four']] as const) events[sequence - 1] = prompt(sequence, text);
    return events;
  };

  test('reads the outline: the listed prompts, then labels for older ones page by page', async () => {
    const setupResult = setup(journalWithPrompts());
    const { deps, routes, flush, events } = setupResult;
    const asked: string[] = [];
    const sequences = [100, 400, 700, 950];
    routes['/v2/conversations/c1/turns'] = (query) => {
      asked.push(query.toString());
      const before = Number(query.get('beforeSequence') ?? Number.MAX_SAFE_INTEGER);
      const after = Number(query.get('afterSequence') ?? 0);
      const limit = Number(query.get('limit'));
      // Two prompts per page, newest first.
      const inRange = sequences.filter((sequence) => sequence > after && sequence <= before).slice(-Math.min(limit, 2));
      const hasMore = sequences.some((sequence) => sequence > after && sequence < (inRange[0] ?? 0));
      return { conversationId: 'c1', sequences, events: inRange.map((sequence) => events[sequence - 1]), hasMore, beforeSequence: (inRange[0] ?? 1) - 1 };
    };
    const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 1000, running: false, readOnly: false }, deps);
    chat.open();
    await flush();
    await chat.loadTurnOutline();
    expect(chat.turnOutline.get()).toEqual({ sequences, previews: { 100: 'one', 400: 'two', 700: 'three', 950: 'four' } });
    expect(asked).toEqual(['limit=100&historyEncryption=1', 'beforeSequence=400&limit=100&historyEncryption=1']);
    chat.close();
  });

  test('reveals a turn below the window by paging back to it in one update, on whole turns', async () => {
    const { deps, flush, replays } = setup(journalWithPrompts());
    const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 1000, running: false, readOnly: false }, deps);
    chat.open();
    await flush();
    const outgoing = () => chat.state.get().runtime?.timeline.filter((entry) => entry.kind === 'outgoing').map((entry) => entry.subtitle) ?? [];
    expect(outgoing()).toEqual(['four']);
    const opened = replays.length;
    let updates = 0;
    let last = chat.state.get().runtime;
    const stop = chat.state.subscribe(() => {
      const runtime = chat.state.get().runtime;
      if (runtime !== last) updates += 1;
      last = runtime;
    });
    expect(await chat.revealTurn(400)).toBe(true);
    stop();
    expect(updates).toBe(1);
    expect(outgoing()).toEqual(['four', 'three', 'two']);
    // One page reaching a little past the prompt, at summary detail.
    expect(replays.slice(opened)).toEqual([{ before: 949, detail: 'summary' }]);
    expect(chat.state.get().runtime?.timeline.some((entry) => (entry.sequence ?? 0) < 400)).toBe(false);
    // Already loaded: nothing more is fetched.
    expect(await chat.revealTurn(700)).toBe(true);
    expect(replays.length).toBe(opened + 1);
    chat.close();
  });
});

describe('sent attachments', () => {
  const content = [{ type: 'file', path: '/uploads/u1/a.md', name: 'a.md' }];

  test('a prompt with attachments shows them under its message', async () => {
    const { deps, live, flush } = setup(done);
    const store = new SentAttachmentReceipts(null);
    const chat = open({ ...deps, receipts: { store, ephemeral: () => false } }, 3);
    await flush();
    expect(await chat.send('look', { content: [{ type: 'file', path: '/uploads/u1/a.md', name: 'a.md' }] })).toBe('sent');
    live(event(4, 'message.created', { role: 'user', turnId: 't9', clientRequestId: 'cmd-1', content: 'look' }));
    await flush();
    expect(store.attachmentsFor('b1:c1', 'e4').map((item) => item.name)).toEqual(['a.md']);
  });

  test('a stored receipt reads its message back in full detail once it shows', async () => {
    const events = [event(1, 'message.created', { role: 'user', turnId: 't1', content: 'look', retryRequest: { text: 'look', content } }), ...done.map((item) => ({ ...item, sequence: item.sequence + 1, eventId: `e${item.sequence + 1}` }))];
    const { deps, flush, replays } = setup(events, withoutRequest);
    const store = new SentAttachmentReceipts({
      getJson: async () => [{ conversationId: 'b1:c1', requestId: 'r1', eventId: 'e1', turnId: 't1' }],
      setJson: async () => undefined,
      remove: async () => undefined,
    });
    await store.hydrate();
    open({ ...deps, receipts: { store, ephemeral: () => false } }, 4);
    await flush();
    // The message alone, at full detail (the journal's default: no `detail` parameter).
    expect(replays).toContainEqual({ after: 0, detail: null });
    expect(store.attachmentsFor('b1:c1', 'e1').map((item) => item.name)).toEqual(['a.md']);
  });
});

describe('a send whose acknowledgement was lost', () => {
  const lost = (id: string) => { throw new ProtocolCommandError(t('proto.unconfirmed'), 'unknown', id); };
  const started = (sequence: number, clientRequestId: string) => [
    event(sequence, 'message.created', { role: 'user', text: 'hello', turnId: 't2', clientRequestId }),
    event(sequence + 1, 'turn.started', { turnId: 't2', clientRequestId }),
  ];

  test('is bound to its turn when the journal holds it, and the draft is dropped', async () => {
    const { deps, commands, ids, flush, answers, events } = setup([...done]);
    answers['conversation.prompt'] = () => {
      // The backend ran it; only the answer went missing.
      events.push(...started(4, 'p1'));
      return lost('p1');
    };
    const chat = open({ ...deps, newRequestId: () => 'p1', wait: async () => undefined }, 3);
    await flush();
    expect(await chat.send('hello')).toBe('unknown');
    await flush();
    expect(chat.state.get().submission).toBeNull();
    expect(chat.state.get().settled).toEqual({ requestId: 'p1', delivered: true });
    expect(chat.state.get().error).not.toBe(t('sess.sendRestoredDraft'));
    // The prompt's command id is its clientRequestId, and it is never sent twice.
    expect(commands.filter((command) => command.type === 'conversation.prompt')).toHaveLength(1);
    expect(ids[commands.findIndex((command) => command.type === 'conversation.prompt')]).toBe('p1');
    chat.takeSettled('p1');
    expect(chat.state.get().settled).toBeNull();
  });

  test('keeps the composer locked, then restores the draft when the journal never got it', async () => {
    const { deps, commands, flush, answers } = setup([...done]);
    answers['conversation.prompt'] = () => lost('p1');
    let release: () => void = () => undefined;
    const chat = open({ ...deps, newRequestId: () => 'p1', wait: () => new Promise<void>((resolve) => { release = resolve; }) }, 3);
    await flush();
    const image = { type: 'localImage' as const, path: '/tmp/a.png' };
    expect(await chat.send('hello', { content: [image] })).toBe('unknown');
    await flush();
    // Waiting out the settle window: still unknown, and nothing else goes out.
    expect(chat.state.get().submission).toMatchObject({ phase: 'unknown', kind: 'prompt', requestId: 'p1', text: 'hello', content: [image] });
    const before = commands.length;
    expect(await chat.send('again')).toBe('refused');
    expect(await chat.compact('', false)).toBe(false);
    expect(await chat.respond({ id: 'perm1', turnId: 't1', event: event(3, 'permission.requested'), payload: {} }, true)).toBe(false);
    expect(commands.length).toBe(before);
    release();
    await flush();
    expect(chat.state.get().submission).toBeNull();
    expect(chat.state.get().settled).toEqual({ requestId: 'p1', delivered: false });
    expect(chat.state.get().error).toBe(t('sess.sendRestoredDraft'));
  });

  test('stays unknown while the journal cannot be read, and settles once the link reopens', async () => {
    let offline = false;
    const { deps, flush, answers, events, reconnect } = setup([...done], undefined, async () => {
      if (offline) throw new Error('offline');
    });
    answers['conversation.prompt'] = () => {
      offline = true;
      return lost('p1');
    };
    const chat = open({ ...deps, newRequestId: () => 'p1', wait: async () => undefined }, 3);
    await flush();
    expect(await chat.send('hello')).toBe('unknown');
    await flush();
    expect(chat.state.get().submission?.phase).toBe('unknown');
    expect(chat.state.get().settled).toBeNull();

    offline = false;
    events.push(...started(4, 'p1'));
    reconnect();
    await flush();
    expect(chat.state.get().submission).toBeNull();
    expect(chat.state.get().settled).toEqual({ requestId: 'p1', delivered: true });
  });

  test('a queued message is settled by adding it again under the same item id', async () => {
    const { deps, commands, flush, answers, capabilities } = setup(journal(3));
    capabilities({ backendQueue: true });
    let calls = 0;
    answers['conversation.queue.add'] = (payload) => {
      calls += 1;
      return calls === 1 ? lost('q') : { itemId: payload.itemId, status: 'queued' };
    };
    const chat = open(deps, 3);
    await flush();
    expect(await chat.send('next')).toBe('unknown');
    await flush();
    const adds = commands.filter((command) => command.type === 'conversation.queue.add');
    expect(adds).toHaveLength(2);
    expect(adds[1].payload).toEqual(adds[0].payload);
    expect(adds[0].payload.itemId).toBe('m1');
    expect(commands.some((command) => command.type === 'conversation.prompt')).toBe(false);
    expect(chat.state.get().settled).toEqual({ requestId: 'm1', delivered: true });
  });

  test('an agent that does not report the backend queue is not asked to queue', async () => {
    const { deps, commands, flush, capabilities } = setup(journal(3));
    capabilities({});
    const chat = open(deps, 3);
    await flush();
    expect(await chat.send('next')).toBe('refused');
    expect(chat.state.get().error).toBe(t('sess.queueNeedsUpgrade'));
    expect(commands.some((command) => command.type === 'conversation.queue.add' || command.type === 'conversation.prompt')).toBe(false);
  });

  test('forwards replan fields and emits smart one-shot handoff, replan, and completion callbacks', async () => {
    const { deps, commands, live, flush } = setup(finished());
    const eventsLog: string[] = [];
    const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 2, running: false, readOnly: false }, {
      ...deps,
      onPlanHandoff: (_b, _c, seq, isLive) => eventsLog.push(`handoff:${seq}:${isLive}`),
      onPlanReentered: (_b, _c, seq, isLive) => eventsLog.push(`reentered:${seq}:${isLive}`),
      onTurnCompleted: (_b, _c, seq, deferred) => eventsLog.push(`completed:${seq}:${deferred}`),
    });
    chat.open();
    await flush();

    await chat.send('execute step', {
      model: 'claude-sonnet',
      permissionMode: 'auto',
      workMode: 'implement',
      replan: { model: 'claude-opus', reasoningEffort: 'high' },
    });
    const promptCmd = commands.find((command) => command.type === 'conversation.prompt');
    expect(promptCmd?.payload.replan).toEqual({ model: 'claude-opus', reasoningEffort: 'high' });

    // 1. Plan-approval turn with next_turn deferral does not mark turn.completed as execution end.
    live(event(3, 'turn.started', { turnId: 't-plan' }));
    live(event(4, 'provider.event', { providerMethod: 'plan_handoff', turnId: 't-plan', metadata: { applied: 'next_turn' } }));
    live(event(5, 'turn.completed', { turnId: 't-plan' }));
    // 2. Execution turn self-reenters plan mode, then another turn completes normally.
    live(event(6, 'turn.started', { turnId: 't-exec' }));
    live(event(7, 'provider.event', { providerMethod: 'plan_reentered', turnId: 't-exec' }));
    live(event(8, 'turn.completed', { turnId: 't-exec' }));
    await flush();

    expect(eventsLog).toEqual([
      'completed:2:false',
      'handoff:4:true',
      'completed:5:true',
      'reentered:7:true',
      'completed:8:false',
    ]);
  });
});

describe('stop', () => {
  test('tracks stopping state and ignores duplicate concurrent stop calls', async () => {
    const { deps, commands, flush } = setup(journal(5));
    let releaseCancel: () => void = () => undefined;
    const baseLink = deps.links.link();
    const gatedDeps: ChatDeps = {
      ...deps,
      links: {
        ...deps.links,
        link: () => (!baseLink ? undefined : {
          ...baseLink,
          request: async (type, payload, timeoutMs, id) => {
            const result = await baseLink.request(type, payload, timeoutMs, id);
            if (type === 'conversation.cancel') {
              await new Promise<void>((resolve) => { releaseCancel = resolve; });
            }
            return result;
          },
        }),
      },
    };
    const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 5, running: true, readOnly: false }, gatedDeps);
    chat.open();
    await flush();

    const first = chat.stop();
    const second = chat.stop();
    await Promise.resolve();
    expect(chat.state.get().stopping).toBe(true);
    expect(commands.filter((command) => command.type === 'conversation.cancel')).toEqual([
      { type: 'conversation.cancel', payload: { conversationId: 'c1', turnId: 't1' } },
    ]);

    releaseCancel();
    await Promise.all([first, second]);
    expect(chat.state.get().stopping).toBe(false);
    chat.close();
  });

  test('awaits turn lookup before sending conversation.cancel when turn.started lies below the window', async () => {
    const events = journal(250);
    events[150] = event(151, 'message.created', { role: 'user', text: 'hi', turnId: 't1' });
    let holdLookup = false;
    let lookupHeld = false;
    let releaseLookup: () => void = () => undefined;
    const setupResult = setup(events, (item) => item, async () => {
      if (holdLookup) {
        lookupHeld = true;
        await new Promise<void>((resolve) => { releaseLookup = resolve; });
      }
    });
    const { deps, commands, flush, replays } = setupResult;
    // Once openTail's subscribe returns and resolveTurn starts, pause the lookup replay.
    const baseLink = deps.links.link();
    const gatedDeps: ChatDeps = {
      ...deps,
      links: {
        ...deps.links,
        link: () => (!baseLink ? undefined : {
          ...baseLink,
          request: async (type, payload, timeoutMs, id) => {
            const result = await baseLink.request(type, payload, timeoutMs, id);
            if (type === 'conversation.subscribe') holdLookup = true;
            return result;
          },
        }),
      },
    };
    const tracked = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 250, running: true, readOnly: false }, gatedDeps);
    tracked.open();
    for (let i = 0; i < 30 && !lookupHeld; i += 1) {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(lookupHeld).toBe(true);
    expect(tracked.state.get().runtime?.activeTurnId).toBe('');
    const stopPromise = tracked.stop();
    await Promise.resolve();
    expect(tracked.state.get().stopping).toBe(true);
    expect(commands.some((command) => command.type === 'conversation.cancel')).toBe(false);

    holdLookup = false;
    releaseLookup();
    await stopPromise;
    await flush();
    // Shares the in-flight turn lookup rather than firing a second beforeSequence=150 replay.
    expect(replays.filter((entry) => entry.before === 150)).toHaveLength(1);
    expect(commands.find((command) => command.type === 'conversation.cancel')?.payload).toEqual({ conversationId: 'c1', turnId: 't1' });
    expect(tracked.state.get().stopping).toBe(false);
    tracked.close();
  });

  test('cancels without turnId when sending a prompt is still in flight', async () => {
    const { deps, commands, flush } = setup(finished());
    let releasePrompt: () => void = () => undefined;
    const baseLink = deps.links.link();
    const gatedDeps: ChatDeps = {
      ...deps,
      links: {
        ...deps.links,
        link: () => (!baseLink ? undefined : {
          ...baseLink,
          request: async (type, payload, timeoutMs, id) => {
            if (type === 'conversation.prompt') {
              await new Promise<void>((resolve) => { releasePrompt = resolve; });
            }
            return baseLink.request(type, payload, timeoutMs, id);
          },
        }),
      },
    };
    const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 2, running: false, readOnly: false }, gatedDeps);
    chat.open();
    await flush();

    const sendPromise = chat.send('hello');
    await Promise.resolve();
    expect(chat.state.get().sending).toBe(true);

    await chat.stop();
    expect(commands.find((command) => command.type === 'conversation.cancel')?.payload).toEqual({ conversationId: 'c1' });

    releasePrompt();
    await sendPromise;
    await flush();
    chat.close();
  });

  test('cancels without turnId while conversation is still opening even if target.running is false', async () => {
    const { deps, commands, flush } = setup([]);
    let releaseSubscribe: () => void = () => undefined;
    const baseLink = deps.links.link();
    const gatedDeps: ChatDeps = {
      ...deps,
      links: {
        ...deps.links,
        link: () => (!baseLink ? undefined : {
          ...baseLink,
          request: async (type, payload, timeoutMs, id) => {
            if (type === 'conversation.subscribe') {
              await new Promise<void>((resolve) => { releaseSubscribe = resolve; });
            }
            return baseLink.request(type, payload, timeoutMs, id);
          },
        }),
      },
    };
    const chat = new ChatSession('b1', { kind: 'conversation', conversationId: 'c1', workspaceId: 'w', lastSequence: 0, running: false, readOnly: false }, gatedDeps);
    chat.open();
    await Promise.resolve();
    expect(chat.state.get().opening).toBe(true);

    await chat.stop();
    expect(commands.find((command) => command.type === 'conversation.cancel')?.payload).toEqual({ conversationId: 'c1' });

    releaseSubscribe();
    await flush();
    chat.close();
  });
});
