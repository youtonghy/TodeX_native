import type { V2Message } from '@todex/protocol/v2';
import { AgentBrowserWatches } from './agentBrowser';
import { INITIAL_LINK_STATUS, type LinkEvents, type LinkHandle } from './link';
import { createStore } from './store';

function setup() {
  const sent: { backendId: string; type: string; payload: Record<string, unknown>; idPrefix: string }[] = [];
  let events: LinkEvents = {};
  const watches = new AgentBrowserWatches({
    send: (backendId, type, payload, idPrefix) => { sent.push({ backendId, type, payload, idPrefix }); return true; },
    listen: (listener) => { events = listener; return () => undefined; },
  });
  watches.attach();
  const link = (id: string): LinkHandle => ({
    id, status: createStore(INITIAL_LINK_STATUS), request: async () => ({}), api: () => null,
    fetch: async () => ({ status: 404, headers: {}, body: new Uint8Array() }),
  });
  const frame = (backendId: string, payload: Record<string, unknown>) => {
    const message: V2Message = { type: 'agentBrowser.frame', payload };
    events.onMessage?.(link(backendId), message, {});
  };
  return { watches, sent, frame, reopen: (backendId: string) => events.onOpen?.(link(backendId)) };
}

test('views of one conversation share a watch; the last one unwatches', () => {
  const { watches, sent } = setup();
  const first = watches.watch('b1', 'c1');
  const second = watches.watch('b1', 'c1');
  expect(sent.map((item) => [item.type, item.idPrefix])).toEqual([['agentBrowser.watch', 'abw']]);
  first();
  first();
  expect(sent).toHaveLength(1);
  second();
  expect(sent.map((item) => [item.type, item.payload])).toEqual([
    ['agentBrowser.watch', { conversationId: 'c1' }],
    ['agentBrowser.unwatch', { conversationId: 'c1' }],
  ]);
  expect(sent[1].idPrefix).toBe('abu');
});

test('frames of watched conversations become image views, older or unwatched ones are dropped', () => {
  const { watches, frame } = setup();
  frame('b1', { conversationId: 'c1', seq: 1, mimeType: 'image/jpeg', data: 'AAA', width: 10, height: 5 });
  expect(watches.view('b1', 'c1').frame).toBeNull();
  const stop = watches.watch('b1', 'c1');
  frame('b1', { conversationId: 'c1', seq: 2, mimeType: 'image/jpeg', data: 'BBB', width: 10, height: 5 });
  frame('b1', { conversationId: 'c1', seq: 1, mimeType: 'image/jpeg', data: 'OLD', width: 10, height: 5 });
  // Another backend reusing the id is not this view.
  frame('b2', { conversationId: 'c1', seq: 9, mimeType: 'image/jpeg', data: 'X', width: 1, height: 1 });
  expect(watches.view('b1', 'c1')).toEqual({ frame: { seq: 2, uri: 'data:image/jpeg;base64,BBB', width: 10, height: 5 }, closed: false });
  frame('b1', { conversationId: 'c1', closed: true });
  expect(watches.view('b1', 'c1')).toEqual({ frame: null, closed: true });
  stop();
  expect(watches.view('b1', 'c1')).toEqual({ frame: null, closed: false });
});

test('a reopened link watches again what is still on screen', () => {
  const { watches, sent, reopen } = setup();
  watches.watch('b1', 'c1');
  watches.watch('b2', 'c2');
  sent.length = 0;
  reopen('b1');
  expect(sent.map((item) => [item.backendId, item.type, item.payload])).toEqual([['b1', 'agentBrowser.watch', { conversationId: 'c1' }]]);
});
