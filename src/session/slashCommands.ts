import type { PermissionMode, ProviderCommandDescriptor, ProviderKind } from '@todex/protocol/v2';
import { t, type MessageKey } from '../i18n';
import { CLIENT_COMMAND_INVOCATION, goalCommand, runsAsPrompt, type GoalAction } from './composerSuggestions';

/**
 * TodeX's own slash commands as the phone runs them (the desktop's
 * `SLASH_COMMANDS` in `session/helpers.ts` and `sendSlashCommand` in
 * `session/useTodeXSession.ts`), and Pi's command routing (the desktop's
 * `session/providerCommands.ts`). Planning is pure so Jest drives it; the
 * composer carries the actions out.
 */

type TodexCommand = { name: string; description: MessageKey; argumentHint?: string; needs?: 'conversation' | 'workspace' | 'fork' };

/**
 * The desktop's fallback list (`SLASH_COMMANDS`), in its order, less what the
 * phone cannot run: `/experimental` (desktop feature flags), `/memories` (the
 * desktop's memory page) and `/archive` (the phone has no archive), plus
 * `/retry`, which the desktop runs but does not list.
 */
const TODEX_COMMANDS: readonly TodexCommand[] = [
  { name: 'permissions', description: 'slash.permissions', argumentHint: '[ask|auto|full-access]' },
  { name: 'approve', description: 'slash.approve', argumentHint: '[deny]', needs: 'conversation' },
  { name: 'rename', description: 'slash.rename', argumentHint: '<title>', needs: 'conversation' },
  { name: 'new', description: 'slash.new' },
  { name: 'resume', description: 'slash.resume', needs: 'conversation' },
  { name: 'retry', description: 'slash.retry', needs: 'conversation' },
  { name: 'fork', description: 'slash.fork', needs: 'fork' },
  { name: 'plan', description: 'slash.plan', argumentHint: '[prompt]' },
  { name: 'copy', description: 'slash.copy', needs: 'conversation' },
  { name: 'diff', description: 'slash.diff', needs: 'workspace' },
  { name: 'mention', description: 'slash.mention' },
  { name: 'clear', description: 'slash.new' },
];

/** Commands the desktop runs itself; ones the phone cannot run are refused rather than sent as text. */
const DESKTOP_ONLY = new Set(['experimental', 'memory', 'memories', 'archive']);

export type TodexCommandContext = {
  /** The conversation exists (a draft has none until its first send). */
  conversation: boolean;
  workspace: boolean;
  /** The host can show a fork, and the agent forks this conversation. */
  canFork: boolean;
};

/** The TodeX commands the phone can run here, as menu rows. */
export function todexSlashCommands(context: TodexCommandContext): ProviderCommandDescriptor[] {
  return TODEX_COMMANDS.filter((command) => (
    command.needs === 'conversation' ? context.conversation
      : command.needs === 'workspace' ? context.conversation && context.workspace
        : command.needs === 'fork' ? context.conversation && context.canFork
          : true
  )).map((command) => ({
    name: command.name,
    description: t(command.description),
    source: 'todex',
    invocation: CLIENT_COMMAND_INVOCATION,
    ...(command.argumentHint ? { argumentHint: command.argumentHint } : {}),
  }));
}

const PI_TODEX_COMMANDS = ['compact', 'retry', 'resume', 'memory', 'commands'] as const;
type PiTodexCommand = (typeof PI_TODEX_COMMANDS)[number];
const PI_TODEX_DESCRIPTIONS: Record<Exclude<PiTodexCommand, 'memory'>, MessageKey> = {
  compact: 'piExt.todexCompact',
  retry: 'piExt.todexRetry',
  resume: 'piExt.todexResume',
  commands: 'piExt.todexCommands',
};

/** Pi's `/todex <command>` rows (the desktop's `piTodexCommands`), less `memory`, which has no page on the phone. */
export function piTodexCommands(): ProviderCommandDescriptor[] {
  return (Object.keys(PI_TODEX_DESCRIPTIONS) as (keyof typeof PI_TODEX_DESCRIPTIONS)[]).map((name) => ({
    name: `todex ${name}`,
    description: t(PI_TODEX_DESCRIPTIONS[name]),
    source: 'todex',
    invocation: CLIENT_COMMAND_INVOCATION,
  }));
}

/** A versioned evidence registry, not an inference from command names (the desktop's `piCommandCompatibility`). */
export function piCommandCompatibility(command: ProviderCommandDescriptor, args = ''): { label: string; blocked?: string } {
  const identity = `${command.packageName ?? ''}@${command.packageVersion ?? ''}/${command.name}`;
  const subcommand = args.trim().split(/\s+/)[0] ?? '';
  const terminal = t('piExt.terminalBlocked');
  switch (identity) {
    case 'pi-cache-graph@1.0.2/cache': return { label: t('piExt.compatCache'), ...(['graph', 'stats'].includes(subcommand) ? { blocked: terminal } : {}) };
    case '@tmustier/pi-usage-extension@0.9.4/usage': return { label: t('piExt.compatNeedsTerminal'), blocked: terminal };
    case 'better-custom@0.4.1/better-custom': return { label: t('piExt.compatNeedsTerminal'), blocked: terminal };
    case 'pi-context-usage@1.0.2/context': return { label: t('piExt.compatContextUsage'), ...(subcommand === 'details' ? { blocked: terminal } : {}) };
    case 'pi-context-prune@1.4.0/pruner': return { label: t('piExt.compatContextPrune'), ...(['settings', 'tree'].includes(subcommand) ? { blocked: terminal } : {}) };
    case '@tintinweb/pi-tasks@0.9.0/tasks': return { label: t('piExt.compatTasks') };
    case 'pi-mcp-adapter@2.32.1/mcp': return { label: t('piExt.compatMcp') };
    default: return { label: t('piExt.compatUnknown') };
  }
}

/** Pi's catalog rows with their compatibility label, as the desktop's menu describes them. */
export function describePiCommands(commands: readonly ProviderCommandDescriptor[]): ProviderCommandDescriptor[] {
  return commands.map((command) => ({
    ...command,
    description: `${command.description || `${command.source} command`} · ${piCommandCompatibility(command).label}`,
  }));
}

export type PiCatalog = { status: 'loading' | 'ready' | 'error'; commands: readonly ProviderCommandDescriptor[] };

export type PiRoute =
  | { kind: 'native'; input: string }
  | { kind: 'todex'; command: string; args: string }
  | { kind: 'blocked'; message: string };

/**
 * Where a Pi `/command` goes (the desktop's `routePiSlashCommand`): `/todex
 * <command>` runs in TodeX, a catalog command Pi runs over RPC goes as the
 * prompt, and the rest (unknown, terminal-only, catalog not ready) is blocked
 * with the draft kept.
 */
export function routePiSlashCommand(input: string, catalog: PiCatalog): PiRoute {
  const [name = '', ...args] = input.trim().slice(1).split(/\s+/);
  // The reserved explicit namespace stays usable while discovery is unavailable.
  if (name === 'todex') {
    const command = args[0] ?? '';
    // Only compact takes arguments: instructions for the summary.
    return PI_TODEX_COMMANDS.some((item) => item === command) && (args.length === 1 || command === 'compact')
      ? { kind: 'todex', command, args: input.trim().replace(/^\/todex\s+\S+\s*/, '') }
      : { kind: 'blocked', message: t('piExt.todexUsage') };
  }
  if (catalog.status !== 'ready') return { kind: 'blocked', message: catalog.status === 'error' ? t('piExt.catalogError') : t('piExt.catalogLoading') };
  const command = catalog.commands.find((item) => item.name === name && runsAsPrompt(item));
  if (!command) return { kind: 'blocked', message: t('piExt.noCommand', { name }) };
  const compatibility = piCommandCompatibility(command, args.join(' '));
  return compatibility.blocked ? { kind: 'blocked', message: compatibility.blocked } : { kind: 'native', input };
}

/** The desktop's `PERMISSION_PRESETS` names (and the phone's mode ids) for `/permissions <name>`. */
const PERMISSION_NAMES: Record<string, PermissionMode> = {
  default: 'ask',
  ask: 'ask',
  ':workspace': 'ask',
  'auto-review': 'auto',
  auto: 'auto',
  'full-access': 'full-access',
  ':danger-full-access': 'full-access',
  'accept-edits': 'accept-edits',
};

export type SlashAction =
  /** Not a TodeX command: the text goes to the agent as typed. */
  | { kind: 'text' }
  /** Nothing to do; the draft stays (`/goal` alone). */
  | { kind: 'keep' }
  /** Refused; the draft stays. `title` is the notice's heading where it has one. */
  | { kind: 'refused'; message: string; title?: string }
  | { kind: 'refreshCommands' }
  | { kind: 'compact'; instructions: string }
  | { kind: 'goal'; action: GoalAction; objective: string }
  | { kind: 'retry' }
  | { kind: 'resume' }
  | { kind: 'fork' }
  | { kind: 'rename'; title: string }
  | { kind: 'new' }
  | { kind: 'permissions'; mode: PermissionMode | null }
  | { kind: 'approve'; allow: boolean; requestId?: string }
  | { kind: 'mention' }
  | { kind: 'plan'; prompt: string }
  | { kind: 'diff' }
  | { kind: 'copy' };

export type SlashContext = {
  provider: ProviderKind;
  controlActions: readonly string[];
  /** The agent's catalog (Pi's for this conversation). */
  catalog: readonly ProviderCommandDescriptor[];
  /** Pi's catalog state; other agents ignore it. */
  piStatus: PiCatalog['status'];
  conversation: boolean;
  ephemeral: boolean;
};

const PROMPT_ACTIONS = new Set(['compact', 'retry', 'resume']);

/**
 * What a draft starting with `/` does (the desktop's `sendSlashCommand`, in
 * its order): Pi routing first; `/compact`, `/retry` and `/resume` as control
 * actions where the agent has them, else as the agent's prompt command;
 * `/goal`; the agent's own prompt commands; then TodeX's commands. Text that
 * names none of them goes to the agent as typed (the desktop refuses it; the
 * phone has always sent it, and the agent may know the command).
 */
export function planSlashCommand(input: string, context: SlashContext): SlashAction {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) return { kind: 'text' };
  const [command = '', ...rest] = trimmed.slice(1).trim().split(/\s+/);
  let name = command.toLowerCase();
  let words = rest;
  let argumentText = trimmed.slice(1).trim().slice(command.length).trim();

  if (context.provider === 'pi') {
    const route = routePiSlashCommand(trimmed, { status: context.piStatus, commands: context.catalog });
    if (route.kind === 'blocked') return { kind: 'refused', title: t('sess.piCommand'), message: route.message };
    if (route.kind === 'native') return { kind: 'text' };
    if (route.command === 'commands') return { kind: 'refreshCommands' };
    name = route.command;
    argumentText = route.args;
    words = route.args ? route.args.split(/\s+/) : [];
  }

  // The backend refuses compaction of private conversations, except Pi's.
  if (name === 'compact' && context.provider !== 'pi' && context.ephemeral) return { kind: 'refused', message: t('private.compactRefused') };
  if (PROMPT_ACTIONS.has(name)) {
    const nativeAction = context.controlActions.includes(name);
    // Some agents expose these as catalog commands instead (Claude Code's /compact runs as a prompt).
    const promptCommand = context.catalog.some((item) => item.name.toLowerCase() === name && runsAsPrompt(item));
    if (!context.conversation || (!nativeAction && !promptCommand)) {
      return { kind: 'refused', message: name === 'resume' ? t('sess.resumeNeedsMessage') : t('sess.operationUnsupported') };
    }
    if (!nativeAction) return { kind: 'text' };
    if (name === 'compact') return { kind: 'compact', instructions: argumentText };
    return { kind: name === 'retry' ? 'retry' : 'resume' };
  }
  if (name === 'goal' && context.controlActions.includes('goal')) {
    const goal = goalCommand(`/goal ${argumentText}`);
    // `/goal` alone opens the desktop's goal editor; the phone keeps the draft.
    if (!goal || (goal.action === 'set' && !goal.objective)) return { kind: 'keep' };
    return { kind: 'goal', ...goal };
  }
  // The agent's own prompt commands go to it as prompts.
  if (context.catalog.some((item) => item.name.toLowerCase() === name && runsAsPrompt(item))) return { kind: 'text' };

  switch (name) {
    case 'fork': return { kind: 'fork' };
    case 'rename': return { kind: 'rename', title: argumentText };
    case 'new':
    case 'clear': return { kind: 'new' };
    case 'permissions': return { kind: 'permissions', mode: PERMISSION_NAMES[(words[0] ?? '').toLowerCase()] ?? null };
    case 'approve':
    case 'approval': {
      const deny = /^(deny|decline|reject|no)$/i.test(words[0] ?? '');
      const requestId = words[1];
      return { kind: 'approve', allow: !deny, ...(requestId ? { requestId } : {}) };
    }
    case 'mention': return { kind: 'mention' };
    case 'plan': return { kind: 'plan', prompt: words.join(' ') };
    case 'diff': return { kind: 'diff' };
    case 'copy': return { kind: 'copy' };
    default:
      return DESKTOP_ONLY.has(name) ? { kind: 'refused', message: t('sess.operationUnsupported') } : { kind: 'text' };
  }
}

/** The newest reply with text (the desktop's `copyLastAgentMessage`; the timeline is newest first). */
export function lastReplyText(timeline: readonly { kind: string; subtitle: string }[]): string | null {
  return timeline.find((entry) => entry.kind === 'incoming' && entry.subtitle.trim())?.subtitle ?? null;
}
