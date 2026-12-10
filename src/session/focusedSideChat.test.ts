import { focusSideChat, getFocusedSideChat } from './focusedSideChat';

test('focusSideChat tracks the active visible side chat and ignores stale cleanups', () => {
  const first = { conversationId: 'side-1', addQuote: () => true };
  const second = { conversationId: 'side-2', addQuote: () => true };
  const clearFirst = focusSideChat(first);
  expect(getFocusedSideChat()).toBe(first);

  const clearSecond = focusSideChat(second);
  expect(getFocusedSideChat()).toBe(second);

  // An older pane tearing down after focus moved does not clobber the active side chat.
  clearFirst();
  expect(getFocusedSideChat()).toBe(second);

  clearSecond();
  expect(getFocusedSideChat()).toBeNull();
});
