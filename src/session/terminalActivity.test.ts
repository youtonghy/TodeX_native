import { COMMAND_NOTIFY_MS, IDLE_ACTIVITY, PRINTING_MS, TerminalActivities, decodeOsc52, parseOscProgress } from './terminalActivity';

const shown = { visible: true, replay: false };
const hidden = { visible: false, replay: false };

function activities() {
  let now = 1000;
  const store = new TerminalActivities(undefined, () => now);
  return { store, advance: (ms: number) => { now += ms; } };
}

afterEach(() => jest.useRealTimers());

test('output shows the printing dot until it has been quiet a while', () => {
  jest.useFakeTimers();
  const store = new TerminalActivities(undefined, () => Date.now());
  store.output('k');
  expect(store.get('k').printing).toBe(true);
  jest.advanceTimersByTime(PRINTING_MS - 1);
  store.output('k');
  jest.advanceTimersByTime(PRINTING_MS - 1);
  expect(store.get('k').printing).toBe(true);
  jest.advanceTimersByTime(1);
  expect(store.get('k').printing).toBe(false);
});

test('OSC 7 reports the directory and OSC 133 whether a command runs', () => {
  const { store } = activities();
  expect(store.osc('k', 7, 'file://host/Users/me/my%20dir', shown)).toBeNull();
  expect(store.get('k').cwd).toBe('/Users/me/my dir');
  store.osc('k', 133, 'A', shown);
  expect(store.get('k')).toMatchObject({ commandRunning: false, integrated: true });
  store.osc('k', 133, 'C', shown);
  expect(store.get('k').commandRunning).toBe(true);
  expect(store.osc('k', 133, 'D;0', shown)).toBeNull();
  expect(store.get('k')).toMatchObject({ commandRunning: false, attention: false });
});

test('a command finishing out of sight needs attention, and a long one is announced', () => {
  const { store, advance } = activities();
  store.osc('k', 133, 'C', hidden);
  advance(2000);
  expect(store.osc('k', 133, 'D;0', hidden)).toBeNull();
  expect(store.get('k').attention).toBe(true);
  store.seen('k');
  expect(store.get('k').attention).toBe(false);

  store.osc('k', 133, 'C', hidden);
  advance(COMMAND_NOTIFY_MS);
  expect(store.osc('k', 133, 'D;2', hidden)).toEqual({ kind: 'commandFinished', exitCode: 2, durationMs: COMMAND_NOTIFY_MS });
  // A finish without a start (the prompt drawn again) tells nothing.
  expect(store.osc('k', 133, 'D', hidden)).toBeNull();
});

test('replayed output updates the state but tells the user nothing', () => {
  const { store, advance } = activities();
  const replay = { visible: false, replay: true };
  store.osc('k', 133, 'C', replay);
  advance(COMMAND_NOTIFY_MS * 2);
  expect(store.osc('k', 133, 'D;1', replay)).toBeNull();
  expect(store.get('k').attention).toBe(false);
  expect(store.osc('k', 9, 'Build done', replay)).toBeNull();
  expect(store.osc('k', 52, 'c;aGk=', { visible: true, replay: true })).toBeNull();
});

test('program notifications are rate limited and OSC 9;4 is progress, not a notice', () => {
  const { store, advance } = activities();
  expect(store.osc('k', 9, 'Build done', hidden)).toEqual({ kind: 'notification', title: '', body: 'Build done' });
  expect(store.get('k').attention).toBe(true);
  expect(store.osc('k', 777, 'notify;Tests;All passed', hidden)).toBeNull();
  advance(5000);
  expect(store.osc('k', 777, 'notify;Tests;All passed', shown)).toEqual({ kind: 'notification', title: 'Tests', body: 'All passed' });

  expect(store.osc('k', 9, '4;1;30', shown)).toBeNull();
  expect(store.get('k').progress).toEqual({ state: 1, value: 30 });
  store.osc('k', 9, '4;3', shown);
  expect(store.get('k').progress).toEqual({ state: 3, value: 0 });
  store.osc('k', 9, '4;0', shown);
  expect(store.get('k').progress).toBeNull();
});

test('OSC 52 sets the clipboard only from the terminal on screen, and never reads it', () => {
  const { store } = activities();
  expect(store.osc('k', 52, 'c;aGVsbG8=', shown)).toEqual({ kind: 'clipboard', text: 'hello' });
  expect(store.osc('k', 52, 'c;aGVsbG8=', hidden)).toBeNull();
  expect(store.osc('k', 52, 'c;?', shown)).toBeNull();
  expect(decodeOsc52('c;not base64!')).toBeNull();
  expect(decodeOsc52('nosemicolon')).toBeNull();
  expect(decodeOsc52(`c;${btoa('x'.repeat(100_001))}`)).toBeNull();
});

test('progress reports are parsed strictly', () => {
  expect(parseOscProgress('4;1;100')).toEqual({ state: 1, value: 100 });
  expect(parseOscProgress('4;2;150')).toEqual({ state: 2, value: 100 });
  expect(parseOscProgress('4;0')).toBeNull();
  expect(parseOscProgress('4;9')).toBeUndefined();
  expect(parseOscProgress('hello')).toBeUndefined();
});

test('a closed terminal is forgotten', () => {
  const { store } = activities();
  store.osc('k', 7, 'file:///tmp', shown);
  store.forget('k');
  expect(store.get('k')).toEqual(IDLE_ACTIVITY);
  expect(store.state.get()).toEqual({});
});
