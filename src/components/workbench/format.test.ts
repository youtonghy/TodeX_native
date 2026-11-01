import { appendPlainTerminal, maskedSshOutput, usageStats, withControl } from './format';

test('Ctrl turns a letter into its control character and leaves other input alone', () => {
  expect(withControl('c')).toBe('\x03');
  expect(withControl('C')).toBe('\x03');
  expect(withControl('[')).toBe('\x1b');
  expect(withControl('1')).toBe('1');
  expect(withControl('ls')).toBe('ls');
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
