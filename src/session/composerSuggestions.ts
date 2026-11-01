import {
  buildEntryReferenceSuggestions,
  buildReferenceTypeSuggestions,
  referenceMenuState,
  TYPED_ENTRY_FETCH_LIMIT,
  type ReferenceSuggestion,
  type ReferenceType,
  type WorkspaceEntryLike,
} from '@todex/protocol/referenceMenu';
import type { ProviderCommandDescriptor, ProviderKind, V2ApiClient } from '@todex/protocol/v2';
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

/**
 * The `@` types the phone offers. The desktop also has chat, skill, mcp, ssh
 * and app; their `@type:` stays a plain workspace search here.
 */
export const MOBILE_REFERENCE_TYPES: readonly ReferenceType[] = ['file', 'folder'];

/** What an `@query` lists: the type rows plus an entry search, or one type's entries. */
export type MentionPlan = {
  /** `null` when no entry search runs (`@` alone, or a type the phone lacks). */
  entries: { query: string; mode?: 'file' | 'folder'; limit?: number } | null;
  typeRows: ReferenceSuggestion[];
};

export function mentionPlan(query: string, describe: (type: ReferenceType) => string): MentionPlan {
  const state = referenceMenuState(query);
  if (state.stage === 'item') {
    if (state.type !== 'file' && state.type !== 'folder') return { entries: null, typeRows: [] };
    return { entries: { query: state.query, mode: state.type, limit: TYPED_ENTRY_FETCH_LIMIT }, typeRows: [] };
  }
  const typeRows = buildReferenceTypeSuggestions(state.prefix, describe)
    .filter((row) => MOBILE_REFERENCE_TYPES.some((type) => row.id === `type:${type}`));
  // `@` alone shows only the types, as on the desktop.
  return { entries: state.prefix ? { query: state.prefix } : null, typeRows };
}

/** Workspace entries for a plan's search, as `@` rows (the backend has no kind filter). */
export async function searchMentionEntries(
  api: Pick<V2ApiClient, 'listWorkspaceEntries'>,
  workspacePath: string,
  search: NonNullable<MentionPlan['entries']>,
): Promise<ReferenceSuggestion[]> {
  const { entries } = await api.listWorkspaceEntries(workspacePath, search.query, search.limit);
  const rows: WorkspaceEntryLike[] = entries;
  return buildEntryReferenceSuggestions(rows, search.mode);
}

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
