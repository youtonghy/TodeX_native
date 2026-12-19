import {
  buildEntryReferenceSuggestions,
  TYPED_ENTRY_FETCH_LIMIT,
  type ReferenceMenuState,
  type ReferenceSuggestion,
  type WorkspaceEntryLike,
} from '@todex/protocol/referenceMenu';
import type { PromptSkillRef, ProviderCapabilities, ProviderCommandDescriptor, ProviderKind, SkillCatalogDescriptor, V2ApiClient } from '@todex/protocol/v2';
import { t } from '../i18n';
import { createStore, type Store } from './store';

/** An `@` being typed: `text.slice(start, end)` is `@query`, ending at the caret. */
export type MentionTrigger = { start: number; end: number; query: string };

/**
 * The `@` before the caret that starts a word and has no whitespace after it
 * (the desktop's `findMentionTrigger`).
 */
export function findMentionTrigger(text: string, cursor: number): MentionTrigger | null {
  const end = Math.max(0, Math.min(cursor, text.length));
  const beforeCursor = text.slice(0, end);
  const atIndex = beforeCursor.lastIndexOf('@');
  if (atIndex < 0) return null;
  const prefix = beforeCursor.slice(0, atIndex);
  if (prefix && !/\s$/.test(prefix)) return null;
  const query = beforeCursor.slice(atIndex + 1);
  if (/\s/.test(query) || query.includes('@')) return null;
  return { start: atIndex, end, query };
}

export function insertMention(text: string, trigger: MentionTrigger, insertText: string): string {
  return `${text.slice(0, trigger.start)}${insertText}${text.slice(trigger.end)}`;
}

/** A workspace entry search behind the `@` menu. */
export type EntrySearch = { query: string; mode: 'file' | 'folder'; limit: number };

/**
 * Workspace entries back only the `@file:` / `@folder:` lists (the desktop's
 * `entryMode`): until a type is chosen, `@text` searches nothing.
 */
export function entrySearch(state: ReferenceMenuState): EntrySearch | null {
  if (state.stage === 'item' && (state.type === 'file' || state.type === 'folder')) {
    return { query: state.query, mode: state.type, limit: TYPED_ENTRY_FETCH_LIMIT };
  }
  return null;
}

/**
 * Workspace entries for a search, as `@` rows. The backend has no kind
 * filter, so the list fetches more and filters here; `truncated` says a
 * full page came back, so folders past it may be missing.
 */
export async function searchMentionEntries(
  api: Pick<V2ApiClient, 'listWorkspaceEntries'>,
  workspacePath: string,
  search: EntrySearch,
): Promise<{ rows: ReferenceSuggestion[]; truncated: boolean }> {
  const { entries } = await api.listWorkspaceEntries(workspacePath, search.query, search.limit);
  const found: WorkspaceEntryLike[] = entries;
  return { rows: buildEntryReferenceSuggestions(found, search.mode), truncated: entries.length >= search.limit };
}

/** A catalog skill attached to the next prompt (the desktop's `SelectedSkillAttachment`). */
export type SelectedSkill = { resourceId: string; name: string; path: string; provider: ProviderKind };

const sameSkill = (item: SelectedSkill, skill: SkillCatalogDescriptor) =>
  item.resourceId === skill.resourceId || (item.name === skill.name && item.path === skill.source);

export const isSkillSelected = (selected: readonly SelectedSkill[], skill: SkillCatalogDescriptor) =>
  selected.some((item) => sameSkill(item, skill));

/** Attaches a skill, or detaches it when already attached (the desktop's `toggleCatalogSkill`). */
export function toggleSkill(selected: readonly SelectedSkill[], skill: SkillCatalogDescriptor, provider: ProviderKind): SelectedSkill[] {
  if (isSkillSelected(selected, skill)) return selected.filter((item) => !sameSkill(item, skill));
  return [...selected, { resourceId: skill.resourceId, name: skill.name, path: skill.source, provider }];
}

/** The prompt's `skills` field (the desktop's `promptSkillsFromAttachments`). */
export const promptSkills = (selected: readonly SelectedSkill[]): PromptSkillRef[] =>
  selected.filter((skill) => skill.resourceId).map((skill) => ({ resourceId: skill.resourceId, name: skill.name }));

/** Rows the slash menu shows at most (the desktop's limit). */
export const SLASH_SUGGESTION_LIMIT = 12;

/** The command word while the draft is only `/word` (no argument typed yet). */
export function slashCommandQuery(text: string): string | null {
  const match = /^\/(\S*)$/.exec(text.trimStart());
  return match ? (match[1] ?? '') : null;
}

/**
 * Whether the agent runs this catalog command itself from the prompt text
 * `/name args` (the desktop's `runsAsPrompt`). Commands the desktop client
 * runs (`desktop`, e.g. Codex's) are not offered: sent as text they would
 * reach the agent as a plain message.
 */
export const runsAsPrompt = (command: ProviderCommandDescriptor) =>
  command.invocation === 'prompt' || command.invocation === 'provider-prompt';

/**
 * `/word` suggestions, merged as the desktop's ChatPanel does: commands the
 * app runs itself first (`clientSlashCommands`), replacing catalog commands of
 * the same name; then the agent's catalog when it has one, else TodeX's own
 * commands (`fallback`, `todexSlashCommands`); then `trailing` (Pi's `/todex`
 * commands). From the catalog only commands that work from the phone are
 * listed: the agent's prompt commands, and those it leaves to the client
 * (Codex's `desktop` ones) that the phone runs too, named in `fallback`.
 */
export function slashSuggestions(
  commands: readonly ProviderCommandDescriptor[],
  query: string,
  client: readonly ProviderCommandDescriptor[] = [],
  fallback: readonly ProviderCommandDescriptor[] = [],
  trailing: readonly ProviderCommandDescriptor[] = [],
): ProviderCommandDescriptor[] {
  const needle = query.toLowerCase();
  const matches = (command: ProviderCommandDescriptor) => command.name.toLowerCase().startsWith(needle);
  const own = new Set(client.map((command) => command.name.toLowerCase()));
  const runnable = new Set(fallback.map((command) => command.name.toLowerCase()));
  // A client command without its own description borrows the catalog's (Codex lists `/goal` as one it leaves to the client).
  const described = (command: ProviderCommandDescriptor) => (command.description ? command
    : { ...command, description: commands.find((other) => other.name.toLowerCase() === command.name.toLowerCase())?.description ?? '' });
  const listed = commands.length
    ? commands.filter((command) => runsAsPrompt(command) || runnable.has(command.name.toLowerCase()))
    : fallback;
  return [
    ...client.filter(matches).map(described),
    ...listed.filter((command) => !own.has(command.name.toLowerCase()) && matches(command)),
    ...trailing.filter(matches),
  ].slice(0, SLASH_SUGGESTION_LIMIT);
}

/** A slash command the app runs itself instead of sending it as text. */
export const CLIENT_COMMAND_INVOCATION = 'todex-client';

/**
 * The client's own slash commands (the desktop's `sendSlashCommand`):
 * `/compact` where the agent compacts as a control action (Codex, Pi). Claude
 * Code runs its `/compact` as a prompt, which stays the catalog's. The
 * backend refuses to compact a private conversation, except Pi's.
 */
export function clientSlashCommands(capabilities: Pick<ProviderCapabilities, 'controlActions'> | undefined, provider: ProviderKind, ephemeral: boolean): ProviderCommandDescriptor[] {
  const actions = capabilities?.controlActions ?? [];
  return [
    ...(actions.includes('compact') && !(ephemeral && provider !== 'pi')
      ? [{ name: 'compact', description: t('chat.compactDescription'), source: 'todex', invocation: CLIENT_COMMAND_INVOCATION }] : []),
    // `/goal <objective>` sets the agent's goal; `pause`, `resume` and `clear` act on it (the desktop's `/goal`).
    ...(actions.includes('goal')
      ? [{ name: 'goal', description: '', source: 'todex', invocation: CLIENT_COMMAND_INVOCATION, argumentHint: '<objective>' }] : []),
  ];
}

export type GoalAction = 'set' | 'pause' | 'resume' | 'clear';

/**
 * `/goal …` as the desktop reads it: `pause`, `resume` or `clear` alone act
 * on the goal, anything else (optionally after `set`) is the new objective.
 * `/goal` alone has nothing to do here (the desktop opens its goal editor);
 * null for any other text.
 */
export function goalCommand(text: string): { action: GoalAction; objective: string } | null {
  const match = /^\/goal(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return null;
  const rest = (match[1] ?? '').trim();
  const [first = '', ...others] = rest.split(/\s+/);
  const word = first.toLowerCase();
  if (!others.length && (word === 'pause' || word === 'resume' || word === 'clear')) return { action: word, objective: '' };
  return { action: 'set', objective: word === 'set' ? rest.slice(first.length).trim() : rest };
}

/** `/compact` and its optional instructions, or null for any other text. */
export function compactCommand(text: string): { instructions: string } | null {
  const match = /^\/compact(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return match ? { instructions: (match[1] ?? '').trim() } : null;
}

/** What the catalog needs of the app's links. */
export type CommandLinks = {
  link: (backendId: string) => { api: () => Pick<V2ApiClient, 'listProviderCommands'> | null } | undefined;
};

/**
 * Agent command catalogs per backend and agent (`GET /v2/providers/commands`,
 * loaded like the desktop's command discovery). Pi's catalog belongs to its
 * session, since extensions add commands, so it is kept per conversation.
 */
const COMMAND_CATALOG_TTL_MS = 60_000;

export class CommandCatalog {
  readonly live: Store<Record<string, ProviderCommandDescriptor[]>> = createStore<Record<string, ProviderCommandDescriptor[]>>({});
  private readonly failed = new Set<string>();
  private readonly fetchedAt = new Map<string, number>();
  private readonly inflight = new Map<string, Promise<void>>();

  constructor(private readonly links: CommandLinks) {}

  private key(backendId: string, provider: ProviderKind, conversationId?: string): string {
    return provider === 'pi' ? `${backendId}:${provider}:${conversationId ?? ''}` : `${backendId}:${provider}`;
  }

  commands(backendId: string, provider: ProviderKind, conversationId?: string): ProviderCommandDescriptor[] {
    return this.live.get()[this.key(backendId, provider, conversationId)] ?? [];
  }

  /**
   * Whether a catalog has arrived, for Pi's command routing (the desktop's
   * `ProviderCommandCatalog.status`): a catalog once read stays ready while
   * later reads fail.
   */
  status(backendId: string, provider: ProviderKind, conversationId?: string): 'loading' | 'ready' | 'error' {
    const key = this.key(backendId, provider, conversationId);
    return key in this.live.get() ? 'ready' : this.failed.has(key) ? 'error' : 'loading';
  }

  refresh(backendId: string, provider: ProviderKind, workspacePath: string, conversationId?: string, options: { force?: boolean } = {}): Promise<void> {
    const api = this.links.link(backendId)?.api();
    if (!api) return Promise.resolve();
    const key = this.key(backendId, provider, conversationId);
    const scopeKey = `${key}\u0000${workspacePath}`;
    const running = this.inflight.get(scopeKey);
    if (running) return running;
    const last = this.fetchedAt.get(scopeKey) ?? 0;
    if (!options.force && last > 0 && Date.now() - last < COMMAND_CATALOG_TTL_MS && key in this.live.get()) {
      return Promise.resolve();
    }
    const run = (async () => {
      try {
        const response = await api.listProviderCommands(provider, workspacePath, provider === 'pi' ? conversationId : undefined);
        this.failed.delete(key);
        this.fetchedAt.set(scopeKey, Date.now());
        this.live.set((live) => ({ ...live, [key]: response.commands }));
      } catch {
        // Keep the last good catalog while the backend recovers, as the desktop does.
        this.failed.add(key);
      }
    })().finally(() => {
      if (this.inflight.get(scopeKey) === run) this.inflight.delete(scopeKey);
    });
    this.inflight.set(scopeKey, run);
    return run;
  }
}
