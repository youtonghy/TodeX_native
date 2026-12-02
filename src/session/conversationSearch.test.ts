import { createConversationRuntime, type ConversationRuntime } from '@todex/protocol/conversationRuntime';
import type { TimelineEntry } from '@todex/protocol/mobileParity';
import { ConversationTextIndex, isSearchableMessage, searchSnippet, type SearchSource } from './conversationSearch';
import { createStore, type Store } from './store';

const entry = (id: string, subtitle: string, extra: Partial<TimelineEntry> = {}): TimelineEntry => ({
  id, kind: 'incoming', title: '', subtitle, raw: '', at: 0, category: 'assistant_final', ...extra,
});

const runtime = (conversationId: string, timeline: TimelineEntry[]): ConversationRuntime => ({ ...createConversationRuntime(conversationId, 'w'), timeline });

type SessionState = { conversationId: string; runtime: ConversationRuntime | null };

function session(backendId: string, conversationId: string, timeline: TimelineEntry[]): SearchSource & { state: Store<SessionState> } {
  return { backendId, state: createStore<SessionState>({ conversationId, runtime: runtime(conversationId, timeline) }) };
}

function setup(options: { excluded?: (backendId: string, conversationId: string) => boolean; maxConversations?: number; maxChars?: number } = {}) {
  const sessions = createStore<readonly SearchSource[]>([]);
  const timers: (() => void)[] = [];
  const index = new ConversationTextIndex({
    sessions,
    excluded: options.excluded ?? (() => false),
    schedule: (run) => {
      timers.push(run);
      return () => { timers.splice(timers.indexOf(run), 1); };
    },
    ...(options.maxConversations ? { maxConversations: options.maxConversations } : {}),
    ...(options.maxChars ? { maxChars: options.maxChars } : {}),
  });
  const stop = index.attach();
  const tick = () => { for (const run of timers.splice(0)) run(); };
  return { index, sessions, tick, stop };
}

describe('searchSnippet', () => {
  test('cuts one line around the first match, as the desktop does, and marks the match', () => {
    const text = 'The quick brown fox\n\njumps over the lazy dog and keeps running far beyond the meadow until the evening falls';
    const snippet = searchSnippet(text, 'lazy');
    expect(snippet).not.toBeNull();
    if (!snippet) return;
    expect(snippet.text.startsWith('…')).toBe(true);
    expect(snippet.text.endsWith('…')).toBe(true);
    expect(snippet.text).not.toContain('\n');
    expect(snippet.text.slice(snippet.start, snippet.start + snippet.length)).toBe('lazy');
  });

  test('matches regardless of case and keeps the original spelling', () => {
    // Eight characters before the match, as the desktop cuts.
    expect(searchSnippet('Deploy to PRODUCTION', 'production')).toEqual({ text: '…ploy to PRODUCTION', start: 9, length: 10 });
    expect(searchSnippet('Go to PRODUCTION', 'production')).toEqual({ text: 'Go to PRODUCTION', start: 6, length: 10 });
  });

  test('a short text is not cut, and no match or an empty query gives nothing', () => {
    expect(searchSnippet('hello world', 'world')).toEqual({ text: 'hello world', start: 6, length: 5 });
    expect(searchSnippet('hello world', 'mars')).toBeNull();
    expect(searchSnippet('hello world', '')).toBeNull();
  });
});

test('only prompts and replies with readable text are searched', () => {
  expect(isSearchableMessage(entry('a', 'hi', { kind: 'outgoing', category: undefined }))).toBe(true);
  expect(isSearchableMessage(entry('b', 'reply'))).toBe(true);
  expect(isSearchableMessage(entry('c', 'progress', { category: 'assistant_progress' }))).toBe(true);
  expect(isSearchableMessage(entry('d', 'ls -la', { category: 'tool' }))).toBe(false);
  expect(isSearchableMessage(entry('e', 'notice', { kind: 'system' }))).toBe(false);
  expect(isSearchableMessage(entry('f', 'x', { detailStub: true }))).toBe(false);
  expect(isSearchableMessage(entry('g', 'x', { detailLocked: true }))).toBe(false);
  expect(isSearchableMessage(entry('h', ''))).toBe(false);
});

describe('ConversationTextIndex', () => {
  test('indexes an open chat a moment after it changes, and keeps it after the chat closes', () => {
    const { index, sessions, tick } = setup();
    const chat = session('b1', 'c1', [entry('r1', 'The migration finished'), entry('p1', 'run the migration', { kind: 'outgoing', category: undefined })]);
    sessions.set([chat]);
    // Not read on the render path: only once the timer ran.
    expect(index.snippet('b1', 'c1', 'migration')).toBeNull();
    tick();
    expect(index.version.get()).toBe(1);
    // Newest message first.
    expect(index.snippet('b1', 'c1', 'migration')?.text).toBe('The migration finished');
    expect(index.snippet('b1', 'c1', 'run the')?.text).toBe('run the migration');
    sessions.set([]);
    expect(index.snippet('b1', 'c1', 'finished')).not.toBeNull();
  });

  test('a streamed reply is read once per flush, and an unchanged timeline does not move the version', () => {
    const { index, sessions, tick } = setup();
    const chat = session('b1', 'c1', [entry('r1', 'Hel')]);
    sessions.set([chat]);
    tick();
    const reply = entry('r1', 'Hello there');
    chat.state.set({ conversationId: 'c1', runtime: runtime('c1', [reply]) });
    chat.state.set({ conversationId: 'c1', runtime: runtime('c1', [reply, entry('t', 'tool', { category: 'tool' })]) });
    tick();
    expect(index.version.get()).toBe(2);
    expect(index.snippet('b1', 'c1', 'there')).not.toBeNull();
    // Same messages (a tool row came and went): nothing to match again.
    chat.state.set({ conversationId: 'c1', runtime: runtime('c1', [reply]) });
    tick();
    expect(index.version.get()).toBe(2);
  });

  test('private and unknown conversations are never indexed', () => {
    const { index, sessions, tick } = setup({ excluded: (_backendId, id) => id !== 'c1' });
    sessions.set([session('b1', 'c1', [entry('a', 'open secret')]), session('b1', 'c2', [entry('b', 'private secret')])]);
    tick();
    expect(index.size).toBe(1);
    expect(index.snippet('b1', 'c1', 'secret')).not.toBeNull();
    expect(index.snippet('b1', 'c2', 'secret')).toBeNull();
  });

  test('a conversation that turned out private leaves the index and stops matching', () => {
    let privateIds = new Set<string>();
    const { index, sessions, tick } = setup({ excluded: (_backendId, id) => privateIds.has(id) });
    const chat = session('b1', 'c1', [entry('a', 'hello')]);
    sessions.set([chat]);
    tick();
    privateIds = new Set(['c1']);
    expect(index.snippet('b1', 'c1', 'hello')).toBeNull();
    chat.state.set({ conversationId: 'c1', runtime: runtime('c1', [entry('a', 'hello again')]) });
    tick();
    expect(index.size).toBe(0);
  });

  test('keeps the newest text up to its limits, dropping the least recently updated conversation first', () => {
    const { index, sessions, tick } = setup({ maxConversations: 2, maxChars: 10 });
    sessions.set([session('b1', 'c1', [entry('n', 'newest one'), entry('o', 'oldest one')])]);
    tick();
    expect(index.snippet('b1', 'c1', 'newest')).not.toBeNull();
    expect(index.snippet('b1', 'c1', 'oldest')).toBeNull();
    sessions.set((list) => [...list, session('b1', 'c2', [entry('a', 'two')])]);
    tick();
    sessions.set((list) => [...list, session('b1', 'c3', [entry('a', 'three')])]);
    tick();
    expect(index.size).toBe(2);
    expect(index.snippet('b1', 'c1', 'newest')).toBeNull();
    expect(index.snippet('b1', 'c3', 'three')).not.toBeNull();
  });

  test('forgets a deleted conversation and a whole backend', () => {
    const { index, sessions, tick } = setup();
    sessions.set([session('b1', 'c1', [entry('a', 'alpha')]), session('b1', 'c2', [entry('b', 'beta')]), session('b2', 'c1', [entry('c', 'gamma')])]);
    tick();
    index.forget('b1', 'c2');
    expect(index.snippet('b1', 'c2', 'beta')).toBeNull();
    index.forgetBackend('b1');
    expect(index.snippet('b1', 'c1', 'alpha')).toBeNull();
    expect(index.snippet('b2', 'c1', 'gamma')).not.toBeNull();
  });

  test('stops following the chats when detached', () => {
    const { index, sessions, tick, stop } = setup();
    const chat = session('b1', 'c1', [entry('a', 'first')]);
    sessions.set([chat]);
    stop();
    tick();
    chat.state.set({ conversationId: 'c1', runtime: runtime('c1', [entry('a', 'second')]) });
    tick();
    expect(index.size).toBe(0);
  });
});
