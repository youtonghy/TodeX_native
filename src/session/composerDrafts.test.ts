import { ComposerDrafts, ComposerMemory, appendDraftText, newDraftTarget } from './composerDrafts';

test('a draft is taken once and reports its created conversation once', () => {
  const drafts = new ComposerDrafts();
  const created = jest.fn();
  drafts.put('b1', newDraftTarget('ws'), { text: 'Task: Ship', onCreated: created });
  expect(drafts.take('b2', newDraftTarget('ws'))).toBeNull();
  const draft = drafts.take('b1', newDraftTarget('ws'));
  expect(draft?.text).toBe('Task: Ship');
  expect(drafts.take('b1', newDraftTarget('ws'))).toBeNull();
  draft?.onCreated?.('c1');
  draft?.onCreated?.('c1');
  expect(created).toHaveBeenCalledTimes(1);
  expect(created).toHaveBeenCalledWith('c1');
});

test('appended text reaches an open composer, or waits for the next one', () => {
  const drafts = new ComposerDrafts();
  drafts.append('b', 'c1', '@/w/a.ts ');
  drafts.append('b', 'c1', '@/w/b.ts ');
  expect(drafts.take('b', 'c1')?.text).toBe('@/w/a.ts @/w/b.ts ');
  const heard: string[] = [];
  const stop = drafts.listen('b', 'c1', (text) => heard.push(text));
  drafts.append('b', 'c1', '@/w/c.ts ');
  stop();
  drafts.append('b', 'c1', '@/w/d.ts ');
  expect(heard).toEqual(['@/w/c.ts ']);
  expect(drafts.take('b', 'c1')?.text).toBe('@/w/d.ts ');
});

describe('ComposerMemory', () => {
  const entry = (text: string) => ({ text, skills: [], attachments: { id: text } });

  test('keeps what a composer held per backend and target, and forgets it once empty', () => {
    const memory = new ComposerMemory<string, { id: string }>();
    memory.save('b1', 'c1', entry('half typed'), false);
    expect(memory.get('b1', 'c1')?.text).toBe('half typed');
    expect(memory.get('b2', 'c1')).toBeUndefined();
    memory.save('b1', 'c1', entry(''), true);
    expect(memory.get('b1', 'c1')).toBeUndefined();
  });

  test('a dropped target is forgotten; the oldest go first past the limit', () => {
    const memory = new ComposerMemory<string, { id: string }>();
    memory.save('b1', 'new:w', entry('draft'), false);
    memory.drop('b1', 'new:w');
    expect(memory.get('b1', 'new:w')).toBeUndefined();
    for (let index = 0; index < 51; index += 1) memory.save('b1', `c${index}`, entry(`t${index}`), false);
    expect(memory.get('b1', 'c0')).toBeUndefined();
    expect(memory.get('b1', 'c50')?.text).toBe('t50');
    // Saving again makes an entry the newest.
    memory.save('b1', 'c1', entry('again'), false);
    memory.save('b1', 'c51', entry('t51'), false);
    expect(memory.get('b1', 'c1')?.text).toBe('again');
    expect(memory.get('b1', 'c2')).toBeUndefined();
  });
});

test('a line draft goes on its own line after what the composer holds', () => {
  expect(appendDraftText('', 'Task', true)).toBe('Task');
  expect(appendDraftText('  ', 'Task', true)).toBe('Task');
  expect(appendDraftText('Notes ', 'Task', true)).toBe('Notes\nTask');
  expect(appendDraftText('a', 'b')).toBe('a b');
  expect(appendDraftText('a ', 'b')).toBe('a b');
  const drafts = new ComposerDrafts();
  drafts.append('b', 'c1', 'First', { line: true });
  drafts.append('b', 'c1', 'Second', { line: true });
  expect(drafts.take('b', 'c1')).toEqual({ text: 'First\nSecond', line: true });
  const heard: [string, boolean][] = [];
  const stop = drafts.listen('b', 'c1', (text, line) => heard.push([text, line]));
  drafts.append('b', 'c1', 'Third', { line: true });
  stop();
  expect(heard).toEqual([['Third', true]]);
});

test('a scheduled task draft hands off schedule: true once', () => {
  const drafts = new ComposerDrafts();
  drafts.put('b1', newDraftTarget('ws'), { text: 'Task: Run', schedule: true });
  expect(drafts.take('b1', newDraftTarget('ws'))).toEqual({ text: 'Task: Run', schedule: true });
  expect(drafts.take('b1', newDraftTarget('ws'))).toBeNull();
});
