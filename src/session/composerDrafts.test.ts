import { ComposerDrafts, newDraftTarget } from './composerDrafts';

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
