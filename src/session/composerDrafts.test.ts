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
