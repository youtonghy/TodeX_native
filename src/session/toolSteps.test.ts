import type { TimelineEntry } from '@todex/protocol/mobileParity';
import { setLocale } from '../i18n';
import { foldSubagentSteps, formatElapsed, groupLabel, isToolEntry, subagentRunName, subagentStepState, toolStep } from './toolSteps';

beforeAll(() => setLocale('en'));

let id = 0;
const tool = (payload: unknown, extra: Partial<TimelineEntry> = {}): TimelineEntry => ({
  id: `tool-${(id += 1)}`, kind: 'system', title: '工具调用', subtitle: JSON.stringify(payload), raw: '', at: id, category: 'tool', ...extra,
});
const thinking = (): TimelineEntry => ({ id: `r-${(id += 1)}`, kind: 'system', title: '思考中', subtitle: 'hmm', raw: '', at: id, category: 'reasoning' });

const claudeRead = (path: string) => tool({ tool: { type: 'tool_use', name: 'Read', input: { file_path: path } } });
const claudeEdit = (path: string) => tool({ tool: { type: 'tool_use', name: 'Edit', input: { file_path: path } } });
const claudeBash = (command: string) => tool({ tool: { type: 'tool_use', name: 'Bash', input: { command } } });

test('reads and edits name their files as chips, at most three then +N', () => {
  expect(toolStep(claudeRead('/repo/src/page.tsx'), false)).toMatchObject({
    state: 'completed', title: 'Read', chips: ['page.tsx'], moreChips: 0,
  });
  const patch = tool({ type: 'fileChange', status: 'completed', changes: ['a', 'b', 'c', 'd', 'e'].map((name) => ({ path: `/r/${name}.ts` })) });
  expect(toolStep(patch, false)).toMatchObject({ title: 'Edit', chips: ['a.ts', 'b.ts', 'c.ts'], moreChips: 2 });
});

test('commands read as a verb and their command; unknown tools keep name · argument', () => {
  expect(toolStep(claudeBash('pnpm test'), false).title).toBe('Run pnpm test');
  expect(toolStep(tool({ type: 'commandExecution', command: 'ls -la', status: 'completed' }), false).title).toBe('Run ls -la');
  expect(toolStep(tool({ toolName: 'mcp__linear__get_issue', arguments: { query: 'TDX-1' } }), false).title).toBe('mcp__linear__get_issue · TDX-1');
  expect(toolStep(tool({ tool: { type: 'tool_use', name: 'ExitPlanMode', input: {} } }), false).title).toBe('Submit plan');
});

test('ACP calls fall back to their kind and locations', () => {
  const step = toolStep(tool({ toolName: 'fs_peek', kind: 'read', locations: [{ path: '/w/README.md' }] }), false);
  expect(step).toMatchObject({ title: 'Read', chips: ['README.md'] });
});

test('a failed call without error text shows its output as the error', () => {
  const step = toolStep(tool({ toolName: 'bash', arguments: { command: 'false' }, result: 'exit 1', isError: true }), true);
  expect(step).toMatchObject({ state: 'failed', errorText: 'exit 1', output: undefined });
});

test('an unfinished call runs only inside the active group', () => {
  const call = claudeBash('sleep 5');
  expect(toolStep(call, true).state).toBe('running');
  expect(toolStep(call, false).state).toBe('completed');
});

test('a running group names its current call', () => {
  expect(groupLabel([thinking(), claudeRead('/a/page.tsx')], true, false)).toBe('Reading page.tsx');
  expect(groupLabel([tool({ tool: { type: 'tool_use', name: 'Bash', input: {} } })], true, false)).toBe('Running a command');
  expect(groupLabel([claudeRead('/a/b.ts'), thinking()], true, false)).toBe('Thinking');
  expect(groupLabel([claudeRead('/a/b.ts')], true, true)).toBe('Awaiting approval');
});

test('a finished group tallies what it did, folding the rest into more steps', () => {
  const entries = [claudeEdit('/a/x.ts'), claudeEdit('/a/y.ts'), claudeEdit('/a/x.ts'), claudeBash('pnpm test'), claudeRead('/a/z.ts'),
    tool({ toolName: 'grep', arguments: { pattern: 'foo' } }), tool({ toolName: 'grep', arguments: { pattern: 'bar' } })];
  expect(groupLabel(entries, false, false)).toBe('Edited 2 files · Ran 1 command · Read 1 file · 2 more steps');
});

test('a finished group with unloaded stubs keeps the generic title', () => {
  expect(groupLabel([claudeBash('ls'), { ...claudeRead('/a'), detailStub: true }], false, false)).toBe('Work progress');
  expect(groupLabel([thinking()], false, false)).toBe('Work progress');
});

test('tool rows are recognized with or without a category', () => {
  expect(isToolEntry(claudeBash('ls'))).toBe(true);
  expect(isToolEntry({ id: 'x', kind: 'system', title: '工具调用', subtitle: '', raw: '', at: 0 })).toBe(true);
  expect(isToolEntry(thinking())).toBe(false);
});

test('elapsed time reads as seconds, then minutes, then hours', () => {
  expect(formatElapsed(-5)).toBe('0s');
  expect(formatElapsed(12_400)).toBe('12s');
  expect(formatElapsed(185_000)).toBe('3m 05s');
  expect(formatElapsed(3_720_000)).toBe('1h 02m');
});

test('subagent steps fold at their first appearance and count once per subagent', () => {
  const main1 = claudeRead('/a/main.ts');
  const subA1 = tool({ tool: { type: 'tool_use', name: 'Read', input: { file_path: '/a/s1.ts' } } }, { subagentId: 'sub-a' });
  const subB1 = tool({ tool: { type: 'tool_use', name: 'Bash', input: { command: 'ls' } } }, { subagentId: 'sub-b' });
  const subA2 = tool({ tool: { type: 'tool_use', name: 'Edit', input: { file_path: '/a/s2.ts' } } }, { subagentId: 'sub-a' });
  const main2 = claudeBash('pnpm test');

  const folded = foldSubagentSteps([main1, subA1, subB1, subA2, main2]);
  expect(folded.map((step) => (step.type === 'step' ? step.entry.id : `${step.subagentId}:${step.entries.length}`))).toEqual([
    main1.id, 'sub-a:2', 'sub-b:1', main2.id,
  ]);

  expect(groupLabel([main1, subA1, subA2, main2], false, false)).toBe('Ran 1 command · Read 1 file · Ran 1 agent');
  expect(groupLabel([main1, subA1, subB1], false, false)).toBe('Read 1 file · Ran 2 agents');
  expect(groupLabel([main1, subA1], true, false)).toBe('Delegating to an agent');
});

test('subagent state and name prefer the runtime run and fall back to its steps', () => {
  const runningCall = tool({ tool: { type: 'tool_use', name: 'Bash', input: { command: 'sleep 1' } } }, { subagentId: 'sub-1' });
  expect(subagentStepState({ status: 'failed' }, [runningCall], true)).toBe('failed');
  expect(subagentStepState({ status: 'running' }, [runningCall], false)).toBe('running');
  expect(subagentStepState({ status: 'completed' }, [runningCall], true)).toBe('completed');
  expect(subagentStepState(undefined, [runningCall], true)).toBe('running');
  expect(subagentStepState(undefined, [runningCall], false)).toBe('completed');

  expect(subagentRunName({ title: 'Explorer', agentKind: 'research' })).toBe('Explorer');
  expect(subagentRunName({ title: 'Subagent', agentKind: 'research' })).toBe('research');
  expect(subagentRunName({ title: 'Subagent', agentKind: '' })).toBe('');
  expect(subagentRunName(undefined)).toBe('');
});
