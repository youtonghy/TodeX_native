import { referenceMenuState } from '@todex/protocol/referenceMenu';
import type { ProviderCommandDescriptor, ProviderKind, SkillCatalogDescriptor } from '@todex/protocol/v2';
import { clientSlashCommands, CommandCatalog, compactCommand, entrySearch, goalCommand, findMentionTrigger, insertMention, promptSkills, searchMentionEntries, slashCommandQuery, slashSuggestions, toggleSkill } from './composerSuggestions';

test('an @ opens a mention only at a word start, up to the caret', () => {
  expect(findMentionTrigger('see @src/a', 10)).toEqual({ start: 4, end: 10, query: 'src/a' });
  expect(findMentionTrigger('mail a@b.c', 10)).toBeNull();
  expect(findMentionTrigger('@src done', 9)).toBeNull();
  expect(findMentionTrigger('@src done', 4)).toEqual({ start: 0, end: 4, query: 'src' });
  const trigger = findMentionTrigger('open @ap now', 8);
  expect(trigger && insertMention('open @ap now', trigger, '@app.ts ')).toBe('open @app.ts  now');
});

test('workspace search backs only the file and folder lists', () => {
  expect(entrySearch(referenceMenuState(''))).toBeNull();
  // A type must be chosen before anything is searched.
  expect(entrySearch(referenceMenuState('src'))).toBeNull();
  expect(entrySearch(referenceMenuState('file:src'))).toEqual({ query: 'src', mode: 'file', limit: 100 });
  expect(entrySearch(referenceMenuState('folder:src'))).toEqual({ query: 'src', mode: 'folder', limit: 100 });
  expect(entrySearch(referenceMenuState('ssh:prod'))).toBeNull();
});

test('workspace entries become the desktop mention text', async () => {
  const api = {
    listWorkspaceEntries: jest.fn(async () => ({ entries: [
      { name: 'src', path: 'src', kind: 'directory' as const },
      { name: 'app.ts', path: 'src/app.ts', kind: 'file' as const },
    ] })),
  };
  const found = await searchMentionEntries(api, '/repo', { query: 'src', mode: 'file', limit: 100 });
  expect(api.listWorkspaceEntries).toHaveBeenCalledWith('/repo', 'src', 100);
  expect(found.rows.map((row) => row.action)).toEqual([{ kind: 'insert', text: '@file:src/' }, { kind: 'insert', text: '@src/app.ts ' }]);
  expect(found.truncated).toBe(false);
  const folders = await searchMentionEntries(api, '/repo', { query: 'src', mode: 'folder', limit: 2 });
  expect(folders.rows.map((row) => row.action)).toEqual([{ kind: 'insert', text: '@src/ ' }]);
  // A full page may hide folders past it.
  expect(folders.truncated).toBe(true);
});

const skill = (resourceId: string, name: string): SkillCatalogDescriptor => ({
  resourceId, name, description: '', scope: 'user', source: `/skills/${name}`, active: true, valid: true,
});

test('picking a skill twice detaches it, and only skills with a resource id are sent', () => {
  const attached = toggleSkill([], skill('r1', 'review'), 'claude-code');
  expect(attached).toEqual([{ resourceId: 'r1', name: 'review', path: '/skills/review', provider: 'claude-code' }]);
  expect(toggleSkill(attached, skill('r1', 'review'), 'codex')).toEqual([]);
  expect(promptSkills([...attached, { resourceId: '', name: 'x', path: '/x', provider: 'pi' }])).toEqual([{ resourceId: 'r1', name: 'review' }]);
});

const command = (name: string, invocation: string): ProviderCommandDescriptor => ({ name, invocation, description: '', source: 'builtin' });

test('the slash menu lists prompt commands while only the command word is typed', () => {
  expect(slashCommandQuery('  /re')).toBe('re');
  expect(slashCommandQuery('/')).toBe('');
  expect(slashCommandQuery('/review now')).toBeNull();
  expect(slashCommandQuery('say /x')).toBeNull();
  const catalog = [command('review', 'prompt'), command('Resume', 'provider-prompt'), command('remote', 'desktop'), command('init', 'prompt')];
  expect(slashSuggestions(catalog, 're').map((item) => item.name)).toEqual(['review', 'Resume']);
});

test('command catalogs are kept per backend and agent, and per conversation for Pi', async () => {
  const listProviderCommands = jest.fn(async (provider: ProviderKind) => ({ provider, commands: [command(provider, 'prompt')], source: '', fetchedAt: '' }));
  const api = { listProviderCommands };
  const catalog = new CommandCatalog({ link: () => ({ api: () => api }) });
  await catalog.refresh('b1', 'claude-code', '/repo', 'c1');
  await catalog.refresh('b1', 'pi', '/repo', 'c1');
  expect(listProviderCommands).toHaveBeenNthCalledWith(1, 'claude-code', '/repo', undefined);
  expect(listProviderCommands).toHaveBeenNthCalledWith(2, 'pi', '/repo', 'c1');
  expect(catalog.commands('b1', 'claude-code', 'c2').map((item) => item.name)).toEqual(['claude-code']);
  expect(catalog.commands('b1', 'pi', 'c2')).toEqual([]);
  listProviderCommands.mockRejectedValueOnce(new Error('offline'));
  await catalog.refresh('b1', 'claude-code', '/repo');
  expect(catalog.commands('b1', 'claude-code')).toHaveLength(1);
  // Pi's routing waits for its session's catalog; one once read stays ready.
  expect(catalog.status('b1', 'pi', 'c1')).toBe('ready');
  expect(catalog.status('b1', 'pi', 'c2')).toBe('loading');
  expect(catalog.status('b1', 'claude-code')).toBe('ready');
  listProviderCommands.mockRejectedValueOnce(new Error('offline'));
  await catalog.refresh('b1', 'pi', '/repo', 'c2');
  expect(catalog.status('b1', 'pi', 'c2')).toBe('error');
});

test('the app\'s own /compact comes first and replaces the catalog\'s, where the agent compacts as a control action', () => {
  const catalog: ProviderCommandDescriptor[] = [
    { name: 'compact', description: 'agent', source: 'builtin', invocation: 'prompt' },
    { name: 'commit', description: 'c', source: 'builtin', invocation: 'prompt' },
  ];
  const client = clientSlashCommands({ controlActions: ['compact'] }, 'codex', false);
  expect(slashSuggestions(catalog, 'com', client).map((item) => [item.name, item.source])).toEqual([['compact', 'todex'], ['commit', 'builtin']]);
  expect(clientSlashCommands({ controlActions: ['cancel'] }, 'claude-code', false)).toEqual([]);
  expect(clientSlashCommands({ controlActions: ['compact'] }, 'codex', true)).toEqual([]);
  expect(clientSlashCommands({ controlActions: ['compact'] }, 'pi', true)).toHaveLength(1);
});

test('/compact takes optional instructions', () => {
  expect(compactCommand('/compact')).toEqual({ instructions: '' });
  expect(compactCommand('  /compact keep the plan\nand tests ')).toEqual({ instructions: 'keep the plan\nand tests' });
  expect(compactCommand('/compactor')).toBeNull();
  expect(compactCommand('please /compact')).toBeNull();
});

test('/goal sets an objective or acts on the goal; the client entry borrows the catalog\'s description', () => {
  expect(goalCommand('/goal ship the release')).toEqual({ action: 'set', objective: 'ship the release' });
  expect(goalCommand('/goal set pause the rollout')).toEqual({ action: 'set', objective: 'pause the rollout' });
  expect(goalCommand('/goal Pause')).toEqual({ action: 'pause', objective: '' });
  expect(goalCommand('/goal clear the cache')).toEqual({ action: 'set', objective: 'clear the cache' });
  expect(goalCommand('/goal')).toEqual({ action: 'set', objective: '' });
  expect(goalCommand('/goals')).toBeNull();
  const client = clientSlashCommands({ controlActions: ['goal'] }, 'codex', true);
  const catalog: ProviderCommandDescriptor[] = [{ name: 'goal', description: 'Set a goal', source: 'builtin', invocation: 'desktop' }];
  expect(slashSuggestions(catalog, 'go', client).map((item) => [item.name, item.description, item.argumentHint])).toEqual([['goal', 'Set a goal', '<objective>']]);
});
