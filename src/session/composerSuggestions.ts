import {
  buildEntryReferenceSuggestions,
  TYPED_ENTRY_FETCH_LIMIT,
  type ReferenceMenuState,
  type ReferenceSuggestion,
  type WorkspaceEntryLike,
} from '@todex/protocol/referenceMenu';
import type { PromptSkillRef, ProviderCommandDescriptor, ProviderKind, SkillCatalogDescriptor, V2ApiClient } from '@todex/protocol/v2';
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
export type EntrySearch = { query: string; mode?: 'file' | 'folder'; limit?: number };

/**
 * Workspace entries back an untyped `@query` (all kinds) and the `@file:` /
 * `@folder:` lists (the desktop's `entryMode`); `@` alone and other types
 * search nothing.
 */
export function entrySearch(state: ReferenceMenuState): EntrySearch | null {
  if (state.stage === 'type') return state.prefix ? { query: state.prefix } : null;
  if (state.type === 'file' || state.type === 'folder') return { query: state.query, mode: state.type, limit: TYPED_ENTRY_FETCH_LIMIT };
  return null;
}

/**
 * Workspace entries for a search, as `@` rows. The backend has no kind
 * filter, so a typed list fetches more and filters here; `truncated` says a
 * full page came back, so folders past it may be missing.
 */
export async function searchMentionEntries(
  api: Pick<V2ApiClient, 'listWorkspaceEntries'>,
  workspacePath: string,
  search: EntrySearch,
): Promise<{ rows: ReferenceSuggestion[]; truncated: boolean }> {
  const { entries } = await api.listWorkspaceEntries(workspacePath, search.query, search.limit);
  const found: WorkspaceEntryLike[] = entries;
  return { rows: buildEntryReferenceSuggestions(found, search.mode), truncated: search.limit !== undefined && entries.length >= search.limit };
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

export function slashSuggestions(commands: readonly ProviderCommandDescriptor[], query: string): ProviderCommandDescriptor[] {
  const needle = query.toLowerCase();
  return commands
    .filter((command) => runsAsPrompt(command) && command.name.toLowerCase().startsWith(needle))
    .slice(0, SLASH_SUGGESTION_LIMIT);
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
export class CommandCatalog {
  readonly live: Store<Record<string, ProviderCommandDescriptor[]>> = createStore<Record<string, ProviderCommandDescriptor[]>>({});

  constructor(private readonly links: CommandLinks) {}

  private key(backendId: string, provider: ProviderKind, conversationId?: string): string {
    return provider === 'pi' ? `${backendId}:${provider}:${conversationId ?? ''}` : `${backendId}:${provider}`;
  }

  commands(backendId: string, provider: ProviderKind, conversationId?: string): ProviderCommandDescriptor[] {
    return this.live.get()[this.key(backendId, provider, conversationId)] ?? [];
  }

  async refresh(backendId: string, provider: ProviderKind, workspacePath: string, conversationId?: string): Promise<void> {
    const api = this.links.link(backendId)?.api();
    if (!api) return;
    try {
      const response = await api.listProviderCommands(provider, workspacePath, provider === 'pi' ? conversationId : undefined);
      const key = this.key(backendId, provider, conversationId);
      this.live.set((live) => ({ ...live, [key]: response.commands }));
    } catch {
      // Keep the last good catalog while the backend recovers, as the desktop does.
    }
  }
}
