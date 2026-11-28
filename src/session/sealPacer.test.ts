import type { SecureRequest, SecureResponse, SecureTransport } from '@todex/protocol/secureTransport';
import { pacedTransport } from './link';
import { SealPacer } from './sealPacer';

/** A pacer on hand-run timers and a hand-run clock (each seal takes no time unless the test moves it). */
function setup(active = true) {
  const timers: (() => void)[] = [];
  let foreground = active;
  let clock = 0;
  const pacer = new SealPacer((callback) => { timers.push(callback); return timers.length; }, () => foreground, () => clock);
  const turn = async () => {
    const callback = timers.shift();
    callback?.();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { pacer, timers, turn, setForeground: (value: boolean) => { foreground = value; }, advance: (ms: number) => { clock += ms; } };
}

test('the first request of a turn is sealed at once, the others one per turn in order', async () => {
  const { pacer, turn } = setup();
  const sealed: string[] = [];
  const seal = (name: string) => () => { sealed.push(name); return Promise.resolve(name); };
  const first = pacer.run(seal('a'));
  void pacer.run(seal('b'));
  void pacer.run(seal('c'));
  expect(sealed).toEqual(['a']);
  await expect(first).resolves.toBe('a');
  await turn();
  expect(sealed).toEqual(['a', 'b']);
  await turn();
  expect(sealed).toEqual(['a', 'b', 'c']);
  // Nothing waits: the next turn frees the pacer, and a new request goes at once.
  await turn();
  void pacer.run(seal('d'));
  expect(sealed).toEqual(['a', 'b', 'c', 'd']);
});

test('a request a while after the last seal goes at once, before the timer turn', () => {
  const { pacer, advance } = setup();
  const sealed: string[] = [];
  const seal = (name: string) => () => { sealed.push(name); return Promise.resolve(name); };
  void pacer.run(seal('a'));
  // A response came back meanwhile: the thread was free between the two.
  advance(10);
  void pacer.run(seal('b'));
  expect(sealed).toEqual(['a', 'b']);
});

test('outside the foreground requests are sealed at once, and leaving it releases those waiting', async () => {
  const { pacer, setForeground } = setup();
  const sealed: string[] = [];
  const seal = (name: string) => () => { sealed.push(name); return Promise.resolve(name); };
  void pacer.run(seal('a'));
  const waiting = pacer.run(seal('b'));
  expect(sealed).toEqual(['a']);
  setForeground(false);
  pacer.flush();
  await waiting;
  expect(sealed).toEqual(['a', 'b']);
  void pacer.run(seal('c'));
  expect(sealed).toEqual(['a', 'b', 'c']);
});

test('a request cancelled while it waited for its turn is not sealed', async () => {
  const { pacer, turn } = setup();
  const sent: string[] = [];
  const response: SecureResponse = { status: 200, headers: {}, body: new Uint8Array() };
  const transport: SecureTransport = {
    mode: 'v2',
    fetch: async (request) => { sent.push(request.path); return response; },
    fetchStream: async () => { throw new Error('unused'); },
    openSocket: () => { throw new Error('unused'); },
  };
  const paced = pacedTransport(transport, (seal) => pacer.run(seal));
  const controller = new AbortController();
  const request = (path: string, signal?: AbortSignal): SecureRequest => ({ method: 'GET', path, signal });
  void paced.fetch(request('/v2/version'));
  const cancelled = paced.fetch(request('/v2/providers', controller.signal));
  controller.abort(new Error('closed'));
  await turn();
  await expect(cancelled).rejects.toThrow('closed');
  expect(sent).toEqual(['/v2/version']);
});
