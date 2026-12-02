import type { V2Message } from '@todex/protocol/v2';
import { INITIAL_LINK_STATUS, type LinkEvents, type LinkHandle } from './link';
import { createStore } from './store';
import { Terminals, terminalIdFor } from './terminals';

function setup(shellIntegration?: () => boolean) {
  const sent: { type: string; payload: Record<string, unknown> }[] = [];
  let events: LinkEvents = {};
  let open = true;
  const terminals = new Terminals({
    send: (_backendId, type, payload) => {
      if (!open) return false;
      sent.push({ type, payload });
      return true;
    },
    tenantId: () => 'local',
    ...(shellIntegration ? { shellIntegration } : {}),
    listen: (listener) => {
      events = listener;
      return () => {};
    },
  });
  terminals.attach();
  const link: LinkHandle = {
    id: 'b1',
    status: createStore(INITIAL_LINK_STATUS),
    request: async () => ({}),
    api: () => null,
    fetch: async () => ({ status: 404, headers: {}, body: new Uint8Array() }),
  };
  const event = (type: string, payload: Record<string, unknown>, raw: Record<string, unknown> = {}) => {
    const message: V2Message = { type, payload };
    events.onMessage?.(link, message, raw);
  };
  return {
    terminals,
    sent,
    event,
    setOpen: (value: boolean) => { open = value; },
    reopen: () => events.onOpen?.(link),
    output: (id: string) => terminals.stream('b1', id).snapshot(),
  };
}

const launch = { cwd: '/w/app', workspaceId: 'ws1', rows: 30, cols: 100 };

test('opening attaches; a terminal the backend does not run is started in the workspace', () => {
  const { terminals, sent, event } = setup();
  terminals.open('b1', 't1', launch);
  expect(sent).toEqual([{ type: 'terminal.attach', payload: { terminalId: 't1', tenantId: 'local', rows: 30, cols: 100 } }]);
  expect(terminals.state('b1', 't1').phase).toBe('starting');

  event('terminal.attached', { terminalId: 't1', running: false });
  expect(sent[1]).toEqual({ type: 'terminal.start', payload: { terminalId: 't1', tenantId: 'local', workspaceId: 'ws1', cwd: '/w/app', rows: 30, cols: 100 } });
  event('terminal.started', { terminalId: 't1', cwd: '/w/app', shell: '/bin/zsh' });
  expect(terminals.state('b1', 't1')).toMatchObject({ phase: 'running', shell: '/bin/zsh' });
});

test('output is de-duplicated by seq; a gap or a reconnect attaches from the last seq', () => {
  const { terminals, sent, event, output, reopen } = setup();
  terminals.open('b1', 't1', launch);
  event('terminal.attached', { terminalId: 't1', running: true, reset: true, data: 'snap', seq: 4 });
  event('terminal.output', { terminalId: 't1', data: 'a', seq: 4 });
  event('terminal.output', { terminalId: 't1', data: 'b', seq: 5 });
  expect(output('t1')).toBe('snapb');

  event('terminal.output', { terminalId: 't1', data: 'lost', seq: 9 });
  expect(sent.at(-1)).toEqual({ type: 'terminal.attach', payload: { terminalId: 't1', tenantId: 'local', since: 5, rows: 30, cols: 100 } });
  event('terminal.attached', { terminalId: 't1', running: true, reset: false, data: 'cdef', seq: 9 });
  expect(output('t1')).toBe('snapbcdef');

  reopen();
  expect(sent.at(-1)).toMatchObject({ type: 'terminal.attach', payload: { since: 9 } });
});

test('a backend without terminal.attach (an error event) starts the shell instead', () => {
  const { terminals, sent, event } = setup();
  terminals.open('b1', 't1', launch);
  event('error', { message: 'unknown command' }, { pane_id: 't1' });
  expect(sent.at(-1)?.type).toBe('terminal.start');
});

test('an exited shell stays exited until restarted; closing stops a running one', () => {
  const { terminals, sent, event } = setup();
  terminals.open('b1', 't1', launch);
  event('terminal.attached', { terminalId: 't1', running: true, reset: true, data: '', seq: 1 });
  event('terminal.exited', { terminalId: 't1', exitCode: 0 });
  expect(terminals.state('b1', 't1')).toMatchObject({ phase: 'exited', exitCode: 0 });
  // A later attach (the view remounted) does not start a new shell on its own.
  terminals.open('b1', 't1', launch);
  event('terminal.attached', { terminalId: 't1', running: false });
  expect(sent.filter((message) => message.type === 'terminal.start')).toHaveLength(0);

  terminals.restart('b1', 't1');
  expect(sent.at(-1)?.type).toBe('terminal.start');
  event('terminal.started', { terminalId: 't1' });
  terminals.close('b1', 't1');
  expect(sent.at(-1)).toEqual({ type: 'terminal.stop', payload: { terminalId: 't1', tenantId: 'local', force: true } });
  expect(terminals.state('b1', 't1').phase).toBe('idle');
});

test('input and resize go only to a running terminal; sizes stay in the backend limits', () => {
  const { terminals, sent, event } = setup();
  terminals.open('b1', 't1', launch);
  terminals.input('b1', 't1', 'ls\r');
  expect(sent.some((message) => message.type === 'terminal.input')).toBe(false);
  event('terminal.attached', { terminalId: 't1', running: true, reset: true, data: '', seq: 1 });
  terminals.input('b1', 't1', 'ls\r');
  terminals.resize('b1', 't1', 2, 1000);
  expect(sent.slice(-2)).toEqual([
    { type: 'terminal.input', payload: { terminalId: 't1', tenantId: 'local', data: 'ls\r' } },
    { type: 'terminal.resize', payload: { terminalId: 't1', tenantId: 'local', rows: 8, cols: 400 } },
  ]);
});

test('events for terminals this app did not open are ignored', () => {
  const { terminals, event } = setup();
  event('terminal.started', { terminalId: 'desktop-term' });
  expect(terminals.states.get()).toEqual({});
});

test('the shell integration switch goes with workspace and Local shells, not other SSH hosts', () => {
  let enabled = false;
  const { terminals, sent, event } = setup(() => enabled);
  const starts = () => sent.filter((message) => message.type === 'terminal.start').map((message) => message.payload.shellIntegration);
  terminals.open('b1', 'w', launch);
  event('terminal.attached', { terminalId: 'w', running: false });
  terminals.open('b1', 'local', { ...launch, ssh: { host: 'Local' } });
  event('terminal.attached', { terminalId: 'local', running: false });
  enabled = true;
  terminals.open('b1', 'remote', { ...launch, ssh: { host: 'prod' } });
  event('terminal.attached', { terminalId: 'remote', running: false });
  terminals.restart('b1', 'w');
  expect(starts()).toEqual([false, false, undefined, true]);
});

test('terminal ids only use characters the backend accepts', () => {
  expect(terminalIdFor('conv 1/x', 'terminal-abc')).toBe('term_conv_1_x_terminal-abc');
});
