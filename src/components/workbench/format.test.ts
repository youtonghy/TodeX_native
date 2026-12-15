import { appendPlainTerminal, applyTerminalModifiers, cdCommand, countLines, isSshExecFailed, maskedSshOutput, parseKeybarEscapes, resolveTerminalPath, sshExecClearOf, sshExecTranscript, sshExecTurns, usageStats, visibleSshExecs, withAlt, withControl } from './format';

test('Ctrl turns a letter into its control character and leaves other input alone', () => {
  expect(withControl('c')).toBe('\x03');
  expect(withControl('C')).toBe('\x03');
  expect(withControl('[')).toBe('\x1b');
  expect(withControl('1')).toBe('1');
  expect(withControl('ls')).toBe('ls');
});

test('Alt and combined terminal modifiers prefix characters and modify CSI cursor keys', () => {
  expect(withAlt('b')).toBe('\x1bb');
  expect(withAlt('\x1b')).toBe('\x1b');
  expect(withAlt('\x1b[D')).toBe('\x1b[1;3D');
  expect(withAlt('ls')).toBe('ls');

  expect(applyTerminalModifiers('c', { ctrl: false, alt: false })).toBe('c');
  expect(applyTerminalModifiers('c', { ctrl: true, alt: false })).toBe('\x03');
  expect(applyTerminalModifiers('b', { ctrl: false, alt: true })).toBe('\x1bb');
  expect(applyTerminalModifiers('c', { ctrl: true, alt: true })).toBe('\x1b\x03');
  expect(applyTerminalModifiers('\x1b[C', { ctrl: true, alt: false })).toBe('\x1b[1;5C');
  expect(applyTerminalModifiers('\x1b[H', { ctrl: false, alt: true })).toBe('\x1b[1;3H');
  expect(applyTerminalModifiers('\x1b[F', { ctrl: true, alt: true })).toBe('\x1b[1;7F');
});

test('parseKeybarEscapes parses standard escapes and hex bytes while keeping unknown escapes literal', () => {
  expect(parseKeybarEscapes('ls -la\\r')).toBe('ls -la\r');
  expect(parseKeybarEscapes('a\\nb\\tc\\e[A')).toBe('a\nb\tc\x1b[A');
  expect(parseKeybarEscapes('\\\\r\\x03\\x1b')).toBe('\\r\x03\x1b');
  expect(parseKeybarEscapes('\\w\\xZZ\\')).toBe('\\w\\xZZ\\');
});

test('Agent SSH output hides the values the agent never saw and drops escape codes', () => {
  const output = maskedSshOutput({
    output: [{ stream: 'stdout', data: '\x1b[32mtoken=s3cret\x1b[0m done' }, { stream: 'stderr', data: 's3cret' }],
    redactedValues: [{ stream: 'stdout', text: 's3cret', category: 'secret', label: 'secret' }],
  });
  expect(output).toBe('token=•••••• dones3cret');
});

test('usage shows reported values only, labelled by kind', () => {
  const t = (key: string) => key;
  expect(usageStats({ input_tokens: 1200, output_tokens: 0, tool_calls: 3, duration_ms: 65000 }, t)).toEqual([
    { key: 'input_tokens', label: 'aside.subagentUsageInput', text: (1200).toLocaleString() },
    { key: 'tool_calls', label: 'aside.subagentUsageTools', text: '3' },
    { key: 'duration_ms', label: 'aside.subagentDuration', text: '1m 5s' },
  ]);
});

test('the plain-text terminal drops escape codes and applies backspace and carriage return', () => {
  expect(appendPlainTerminal('', '\x1b[1;32muser@host\x1b[0m:~$ ls\r\nREADME.md\r\n')).toBe('user@host:~$ ls\nREADME.md\n');
  expect(appendPlainTerminal('$ ', 'lx\bs')).toBe('$ ls');
  expect(appendPlainTerminal('', 'progress 10%\rprogress 90%\n')).toBe('progress 90%\n');
  expect(appendPlainTerminal('a\n', '\x07b\x1b]0;title\x07c')).toBe('a\nbc');
  expect(appendPlainTerminal('', 'x'.repeat(30), 10)).toBe('x'.repeat(10));
});

test('Agent SSH log helpers: lines, failures, transcript, turns and clear view', () => {
  expect(countLines('')).toBe(0);
  expect(countLines('a\nb\n')).toBe(2);
  expect(isSshExecFailed({ status: 'completed', exitCode: 1 })).toBe(true);
  expect(isSshExecFailed({ status: 'completed', exitCode: 0 })).toBe(false);
  expect(sshExecTranscript([
    { command: 'ls', output: [{ stream: 'stdout', data: '\x1b[1ma\x1b[0m\r\n' }] },
    { command: 'true', output: [] },
  ])).toBe('$ ls\na\n\n$ true');
  const runs = [
    { id: 'r1', turnId: 't1', startedAt: '2026-01-01T00:00:01Z' },
    { id: 'r2', turnId: 't1', startedAt: '2026-01-01T00:00:02Z' },
    { id: 'r3', turnId: 't2', startedAt: '2026-01-01T00:00:03Z' },
  ];
  expect([...sshExecTurns(runs).entries()]).toEqual([['t1', { ordinal: 1, startedAt: '2026-01-01T00:00:01Z' }], ['t2', { ordinal: 2, startedAt: '2026-01-01T00:00:03Z' }]]);
  const clear = sshExecClearOf(runs.slice(0, 2));
  // r3 started after the press; an older call paged in later stays hidden.
  const older = { id: 'r0', turnId: 't0', startedAt: '2026-01-01T00:00:00Z' };
  expect(visibleSshExecs([older, ...runs], clear).map((run) => run.id)).toEqual(['r3']);
});

test('terminal path taps resolve inside the workspace only; cd quotes for the shell', () => {
  expect(resolveTerminalPath('src/a.ts:12:3', '/w/app', '/w')).toBe('/w/app/src/a.ts');
  expect(resolveTerminalPath('../b.md', '/w/app', '/w')).toBe('/w/b.md');
  expect(resolveTerminalPath('/etc/passwd', '/w', '/w')).toBeNull();
  expect(resolveTerminalPath('../../x', '/w/app', '/w')).toBeNull();
  expect(resolveTerminalPath('~/x', '/w', '/w')).toBeNull();
  expect(cdCommand("it's here")).toBe("cd 'it'\\''s here'\r");
});
