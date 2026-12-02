import type { ProviderCommandDescriptor } from '@todex/protocol/v2';
import { t } from '../i18n';
import { clientSlashCommands, slashSuggestions } from './composerSuggestions';
import {
  describePiCommands,
  lastReplyText,
  piTodexCommands,
  planSlashCommand,
  routePiSlashCommand,
  todexSlashCommands,
  type SlashContext,
} from './slashCommands';

const command = (name: string, invocation: string, extra: Partial<ProviderCommandDescriptor> = {}): ProviderCommandDescriptor =>
  ({ name, description: `${name} desc`, source: 'builtin', invocation, ...extra });

const codex: SlashContext = {
  provider: 'codex',
  controlActions: ['compact', 'retry', 'resume', 'fork', 'goal'],
  catalog: [],
  piStatus: 'loading',
  conversation: true,
  ephemeral: false,
};

test('TodeX commands run in the app and never go to the agent as text', () => {
  expect(planSlashCommand('/rename  Release notes ', codex)).toEqual({ kind: 'rename', title: 'Release notes' });
  expect(planSlashCommand('/new', codex)).toEqual({ kind: 'new' });
  expect(planSlashCommand('/clear', codex)).toEqual({ kind: 'new' });
  expect(planSlashCommand('/fork', codex)).toEqual({ kind: 'fork' });
  expect(planSlashCommand('/Diff', codex)).toEqual({ kind: 'diff' });
  expect(planSlashCommand('/copy', codex)).toEqual({ kind: 'copy' });
  expect(planSlashCommand('/mention', codex)).toEqual({ kind: 'mention' });
  expect(planSlashCommand('/plan', codex)).toEqual({ kind: 'plan', prompt: '' });
  expect(planSlashCommand('/plan add the  tests', codex)).toEqual({ kind: 'plan', prompt: 'add the tests' });
  expect(planSlashCommand('/retry', codex)).toEqual({ kind: 'retry' });
  expect(planSlashCommand('/resume', codex)).toEqual({ kind: 'resume' });
  expect(planSlashCommand('/compact keep the plan', codex)).toEqual({ kind: 'compact', instructions: 'keep the plan' });
  expect(planSlashCommand('/goal pause', codex)).toEqual({ kind: 'goal', action: 'pause', objective: '' });
  expect(planSlashCommand('/goal ship it', codex)).toEqual({ kind: 'goal', action: 'set', objective: 'ship it' });
  expect(planSlashCommand('/goal', codex)).toEqual({ kind: 'keep' });
  // Desktop-only commands are refused rather than sent.
  expect(planSlashCommand('/memories', codex)).toEqual({ kind: 'refused', message: t('sess.operationUnsupported') });
  expect(planSlashCommand('/archive', codex)).toEqual({ kind: 'refused', message: t('sess.operationUnsupported') });
  // Anything else goes as typed.
  expect(planSlashCommand('/usr/bin is missing', codex)).toEqual({ kind: 'text' });
  expect(planSlashCommand('hello', codex)).toEqual({ kind: 'text' });
});

test('/permissions takes the desktop preset names, /approve the answer and request id', () => {
  expect(planSlashCommand('/permissions', codex)).toEqual({ kind: 'permissions', mode: null });
  expect(planSlashCommand('/permissions default', codex)).toEqual({ kind: 'permissions', mode: 'ask' });
  expect(planSlashCommand('/permissions auto-review', codex)).toEqual({ kind: 'permissions', mode: 'auto' });
  expect(planSlashCommand('/permissions Full-Access', codex)).toEqual({ kind: 'permissions', mode: 'full-access' });
  expect(planSlashCommand('/permissions bogus', codex)).toEqual({ kind: 'permissions', mode: null });
  expect(planSlashCommand('/approve', codex)).toEqual({ kind: 'approve', allow: true });
  expect(planSlashCommand('/approve deny p2', codex)).toEqual({ kind: 'approve', allow: false, requestId: 'p2' });
  expect(planSlashCommand('/approval no', codex)).toEqual({ kind: 'approve', allow: false });
});

test('compact, retry and resume fall back to the agent\'s prompt command, else are refused', () => {
  const claude: SlashContext = { ...codex, provider: 'claude-code', controlActions: ['cancel'], catalog: [command('compact', 'prompt'), command('plan', 'prompt')] };
  expect(planSlashCommand('/compact', claude)).toEqual({ kind: 'text' });
  expect(planSlashCommand('/retry', claude)).toEqual({ kind: 'refused', message: t('sess.operationUnsupported') });
  expect(planSlashCommand('/resume', claude)).toEqual({ kind: 'refused', message: t('sess.resumeNeedsMessage') });
  // The agent's own prompt command wins over TodeX's of the same name.
  expect(planSlashCommand('/plan now', claude)).toEqual({ kind: 'text' });
  expect(planSlashCommand('/compact', { ...codex, ephemeral: true })).toEqual({ kind: 'refused', message: t('private.compactRefused') });
  expect(planSlashCommand('/retry', { ...codex, conversation: false })).toEqual({ kind: 'refused', message: t('sess.operationUnsupported') });
  // Without the goal action `/goal` is the agent's text.
  expect(planSlashCommand('/goal x', claude)).toEqual({ kind: 'text' });
});

test('Pi commands route through its catalog and the /todex namespace', () => {
  const cache = command('cache', 'prompt', { packageName: 'pi-cache-graph', packageVersion: '1.0.2' });
  const ready = { status: 'ready' as const, commands: [cache, command('review', 'prompt')] };
  expect(routePiSlashCommand('/review this', ready)).toEqual({ kind: 'native', input: '/review this' });
  expect(routePiSlashCommand('/cache export', ready)).toEqual({ kind: 'native', input: '/cache export' });
  expect(routePiSlashCommand('/cache graph', ready)).toEqual({ kind: 'blocked', message: t('piExt.terminalBlocked') });
  expect(routePiSlashCommand('/nope', ready)).toEqual({ kind: 'blocked', message: t('piExt.noCommand', { name: 'nope' }) });
  expect(routePiSlashCommand('/review', { status: 'loading', commands: [] })).toEqual({ kind: 'blocked', message: t('piExt.catalogLoading') });
  expect(routePiSlashCommand('/review', { status: 'error', commands: [] })).toEqual({ kind: 'blocked', message: t('piExt.catalogError') });
  expect(routePiSlashCommand('/todex compact keep it short', { status: 'loading', commands: [] })).toEqual({ kind: 'todex', command: 'compact', args: 'keep it short' });
  expect(routePiSlashCommand('/todex retry now', ready)).toEqual({ kind: 'blocked', message: t('piExt.todexUsage') });

  const pi: SlashContext = { ...codex, provider: 'pi', controlActions: ['compact', 'retry'], catalog: ready.commands, piStatus: 'ready', ephemeral: true };
  expect(planSlashCommand('/review this', pi)).toEqual({ kind: 'text' });
  expect(planSlashCommand('/cache stats', pi)).toEqual({ kind: 'refused', title: t('sess.piCommand'), message: t('piExt.terminalBlocked') });
  // Pi compacts private conversations too.
  expect(planSlashCommand('/todex compact keep it short', pi)).toEqual({ kind: 'compact', instructions: 'keep it short' });
  expect(planSlashCommand('/todex retry', pi)).toEqual({ kind: 'retry' });
  expect(planSlashCommand('/todex resume', pi)).toEqual({ kind: 'refused', message: t('sess.resumeNeedsMessage') });
  expect(planSlashCommand('/todex commands', pi)).toEqual({ kind: 'refreshCommands' });
  expect(planSlashCommand('/todex memory', pi)).toEqual({ kind: 'refused', message: t('sess.operationUnsupported') });
  expect(describePiCommands([cache])[0]?.description).toBe(`cache desc · ${t('piExt.compatCache')}`);
});

test('the / menu lists the catalog when there is one, else TodeX\'s commands, as the desktop', () => {
  const todex = todexSlashCommands({ conversation: true, workspace: true, canFork: true });
  expect(todex.map((item) => item.name)).toEqual(['permissions', 'approve', 'rename', 'new', 'resume', 'retry', 'fork', 'plan', 'copy', 'diff', 'mention', 'clear']);
  // A draft offers only what works before the conversation exists.
  expect(todexSlashCommands({ conversation: false, workspace: true, canFork: true }).map((item) => item.name)).toEqual(['permissions', 'new', 'plan', 'mention', 'clear']);
  expect(slashSuggestions([], 're', [], todex).map((item) => item.name)).toEqual(['rename', 'resume', 'retry']);

  // Codex lists its TUI commands as `desktop` ones: those the phone runs are offered with Codex's description.
  const catalog = [command('rename', 'desktop'), command('logout', 'desktop'), command('compact', 'desktop'), command('review', 'prompt')];
  const client = clientSlashCommands({ controlActions: ['compact'] }, 'codex', false);
  expect(slashSuggestions(catalog, '', client, todex).map((item) => [item.name, item.description])).toEqual([
    ['compact', t('chat.compactDescription')],
    ['rename', 'rename desc'],
    ['review', 'review desc'],
  ]);
  // Pi: its catalog, then /todex.
  expect(slashSuggestions([command('review', 'prompt')], 't', [], [], piTodexCommands()).map((item) => item.name)).toEqual(['todex compact', 'todex retry', 'todex resume', 'todex commands']);
});

test('/copy takes the newest reply with text', () => {
  expect(lastReplyText([{ kind: 'outgoing', subtitle: 'q' }, { kind: 'incoming', subtitle: ' ' }, { kind: 'incoming', subtitle: 'answer' }])).toBe('answer');
  expect(lastReplyText([{ kind: 'outgoing', subtitle: 'q' }])).toBeNull();
});
