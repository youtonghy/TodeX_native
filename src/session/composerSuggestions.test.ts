import type { ProviderCommandDescriptor, ProviderKind } from '@todex/protocol/v2';
import { CommandCatalog, findMentionTrigger, insertMention, mentionPlan, searchMentionEntries, slashCommandQuery, slashSuggestions } from './composerSuggestions';

test('an @ opens a mention only at a word start, up to the caret', () => {
  expect(findMentionTrigger('see @src/a', 10)).toEqual({ start: 4, end: 10, query: 'src/a' });
  expect(findMentionTrigger('mail a@b.c', 10)).toBeNull();
  expect(findMentionTrigger('@src done', 9)).toBeNull();
  expect(findMentionTrigger('@src done', 4)).toEqual({ start: 0, end: 4, query: 'src' });
  const trigger = findMentionTrigger('open @ap now', 8);
  expect(trigger && insertMention('open @ap now', trigger, '@app.ts ')).toBe('open @app.ts  now');
});

test('the @ menu offers file and folder types and searches what is typed', () => {
  const describe = (type: string) => type;
  expect(mentionPlan('', describe)).toEqual({ entries: null, typeRows: expect.arrayContaining([expect.objectContaining({ label: '@file:' }), expect.objectContaining({ label: '@folder:' })]) });
  expect(mentionPlan('', describe).typeRows).toHaveLength(2);
  expect(mentionPlan('fi', describe)).toEqual({ entries: { query: 'fi' }, typeRows: [expect.objectContaining({ label: '@file:' })] });
  expect(mentionPlan('folder:src', describe)).toEqual({ entries: { query: 'src', mode: 'folder', limit: 100 }, typeRows: [] });
  // Types only the desktop lists stay closed.
  expect(mentionPlan('chat:x', describe)).toEqual({ entries: null, typeRows: [] });
});

test('workspace entries become the desktop mention text', async () => {
  const api = {
    listWorkspaceEntries: jest.fn(async () => ({ entries: [
      { name: 'src', path: 'src', kind: 'directory' as const },
      { name: 'app.ts', path: 'src/app.ts', kind: 'file' as const },
    ] })),
  };
  const rows = await searchMentionEntries(api, '/repo', { query: 'src' });
  expect(api.listWorkspaceEntries).toHaveBeenCalledWith('/repo', 'src', undefined);
  expect(rows.map((row) => row.action)).toEqual([{ kind: 'insert', text: '@src' }, { kind: 'insert', text: '@src/app.ts ' }]);
  const folders = await searchMentionEntries(api, '/repo', { query: 'src', mode: 'folder', limit: 100 });
  expect(folders.map((row) => row.action)).toEqual([{ kind: 'insert', text: '@src/ ' }]);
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
});
