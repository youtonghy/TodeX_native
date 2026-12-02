import type { HostApp } from '@todex/protocol/agentDesktop';
import type { CapabilityCatalogMap } from '@todex/protocol/capabilityCatalog';
import { ConnectionError } from '@todex/protocol/connectionError';
import { conversationTranscriptMarkdown, fetchConversationTranscriptTail } from '@todex/protocol/conversationExport';
import type { HistoryDecryptor } from '@todex/protocol/historyEncryption';
import type { SshHost } from '@todex/protocol/ssh';
import { normalizeConversationEvent, type AgentPreset, type ConversationEvent, type ProviderKind, type V2ApiClient } from '@todex/protocol/v2';
import { t } from '../i18n';
import type { ConversationItem } from './conversations';
import { createStore, type Store } from './store';

export type ReferenceApi = Pick<V2ApiClient, 'listSkillCatalog' | 'listMcpCatalog' | 'listSshHosts' | 'listComputerApps' | 'listAgentPresets'>;

export type ReferenceLinks = {
  link: (backendId: string) => { api: () => ReferenceApi | null } | undefined;
};

/** `@app:` hosts' apps; `empty` says why there are none (the desktop's `hostApps`). */
export type HostAppList = { apps: HostApp[]; empty?: 'off' | 'unsupported' | 'failed' };

/** `@agent:` presets; `empty` says why there are none (the desktop's `agentPresets` in `ChatPanel`). */
export type AgentPresetList = { presets: AgentPreset[]; empty?: 'unsupported' | 'failed' };

/** Skill and MCP catalogs belong to a workspace: the same path on two backends is two workspaces. */
export const capabilityScope = (backendId: string, workspacePath: string) => `${backendId}\n${workspacePath}`;

/**
 * What the composer's `@skill:`, `@mcp:`, `#`, `@ssh:`, `@app:` and `@agent:` menus list,
 * read from each backend the first time a menu needs it (the desktop loads
 * the same lists in `useTodeXSession`). A failed read is retried the next
 * time its menu opens.
 */
export class ReferenceSources {
  readonly capabilities: Store<Record<string, CapabilityCatalogMap>> = createStore<Record<string, CapabilityCatalogMap>>({});
  /** Undefined until loaded; a failed read lists no hosts. */
  readonly sshHosts: Store<Record<string, SshHost[] | undefined>> = createStore<Record<string, SshHost[] | undefined>>({});
  readonly apps: Store<Record<string, HostAppList | undefined>> = createStore<Record<string, HostAppList | undefined>>({});
  private readonly sshPending = new Set<string>();
  private readonly sshFailed = new Set<string>();
  private readonly appsPending = new Set<string>();
  readonly agentPresets: Store<Record<string, AgentPresetList | undefined>> = createStore<Record<string, AgentPresetList | undefined>>({});
  private readonly presetsPending = new Set<string>();

  constructor(private readonly links: ReferenceLinks) {}

  /** Loads the providers' catalogs that are missing or failed. */
  ensureCapabilities(backendId: string, workspacePath: string, providers: readonly ProviderKind[]): void {
    const api = this.links.link(backendId)?.api();
    if (!api || !workspacePath) return;
    const scope = capabilityScope(backendId, workspacePath);
    for (const provider of providers) {
      const status = this.capabilities.get()[scope]?.[provider]?.status;
      if (status === 'loading' || status === 'ready') continue;
      this.setCatalog(scope, provider, { status: 'loading' });
      Promise.all([api.listSkillCatalog(provider, workspacePath), api.listMcpCatalog(provider, workspacePath)])
        .then(([skills, mcp]) => this.setCatalog(scope, provider, { status: 'ready', skills, mcp }))
        .catch((error: unknown) => this.setCatalog(scope, provider, {
          status: 'error',
          error: error instanceof Error ? error.message : t('sess.catalogReadFailed'),
        }));
    }
  }

  /** Hosts are read once per backend; a failed read is retried. */
  ensureSshHosts(backendId: string): void {
    if (this.sshPending.has(backendId) || (this.sshHosts.get()[backendId] && !this.sshFailed.has(backendId))) return;
    const api = this.links.link(backendId)?.api();
    if (!api) return;
    this.sshPending.add(backendId);
    api.listSshHosts()
      .then((result) => {
        this.sshFailed.delete(backendId);
        this.sshHosts.set((all) => ({ ...all, [backendId]: result.hosts }));
      })
      .catch(() => {
        this.sshFailed.add(backendId);
        this.sshHosts.set((all) => ({ ...all, [backendId]: [] }));
      })
      .finally(() => this.sshPending.delete(backendId));
  }

  /**
   * A 409 means Computer Use is off and a 404 a backend without the list;
   * both show as the empty text. Off and failed are read again next time,
   * so turning Computer Use on shows the list without a restart.
   */
  ensureApps(backendId: string): void {
    const current = this.apps.get()[backendId];
    if (this.appsPending.has(backendId) || (current && current.empty !== 'off' && current.empty !== 'failed')) return;
    const api = this.links.link(backendId)?.api();
    if (!api) return;
    this.appsPending.add(backendId);
    api.listComputerApps()
      .then((result) => this.apps.set((all) => ({ ...all, [backendId]: { apps: result.apps } })))
      .catch((error: unknown) => {
        const status = error instanceof ConnectionError ? error.httpStatus : undefined;
        const empty = status === 409 ? 'off' : status === 404 ? 'unsupported' : 'failed';
        this.apps.set((all) => ({ ...all, [backendId]: { apps: [], empty } }));
      })
      .finally(() => this.appsPending.delete(backendId));
  }

  /**
   * Read again each time the `@agent:` menu opens, so presets created in
   * Settings meanwhile show (the list read before stays up while it loads);
   * a 404 is a backend without presets and is not asked again.
   */
  ensureAgentPresets(backendId: string): void {
    if (this.presetsPending.has(backendId) || this.agentPresets.get()[backendId]?.empty === 'unsupported') return;
    const api = this.links.link(backendId)?.api();
    if (!api) return;
    this.presetsPending.add(backendId);
    api.listAgentPresets()
      .then((result) => this.agentPresets.set((all) => ({ ...all, [backendId]: { presets: result.presets } })))
      .catch((error: unknown) => {
        const status = error instanceof ConnectionError ? error.httpStatus : undefined;
        this.agentPresets.set((all) => ({ ...all, [backendId]: { presets: [], empty: status === 404 ? 'unsupported' : 'failed' } }));
      })
      .finally(() => this.presetsPending.delete(backendId));
  }

  private setCatalog(scope: string, provider: ProviderKind, state: CapabilityCatalogMap[ProviderKind]): void {
    this.capabilities.set((all) => ({ ...all, [scope]: { ...all[scope], [provider]: state } }));
  }
}

/** Largest Markdown document `@chat:` attaches (the desktop's `MAX_COMPOSER_TEXT_BYTES`). */
export const CHAT_REFERENCE_MAX_BYTES = 512 * 1024;

/** Conversations `@chat:` may reference: titled (so readable here), not private, not an Agent Calling child. */
export function referencableConversation(item: ConversationItem): boolean {
  return item.title !== null && !item.ephemeral && !item.manifest.parentConversationId;
}

/**
 * Another conversation as Markdown, newest messages first within the budget
 * (the desktop's `exportConversationMarkdown`). History is end-to-end
 * encrypted, so it is read and decrypted here, page by page from the end.
 */
export async function exportConversationMarkdown(
  api: Pick<V2ApiClient, 'replayEventsBefore'>,
  decryptor: Pick<HistoryDecryptor, 'decryptPage'>,
  item: ConversationItem,
  maxBytes = CHAT_REFERENCE_MAX_BYTES,
): Promise<string> {
  // A private conversation's content never leaves it.
  if (item.ephemeral) throw new Error(t('private.exportRefused'));
  const title = item.title ?? '';
  const transcript = await fetchConversationTranscriptTail(async (id, before, limit) => {
    const page = await decryptor.decryptPage(await api.replayEventsBefore(id, before, limit, 'full'), 'full', id);
    return { ...page, events: page.events.map(normalizeConversationEvent).filter((event): event is ConversationEvent => event !== null) };
  }, item.id, item.workspaceId, { title, maxBytes });
  return conversationTranscriptMarkdown(transcript.entries, { title, maxBytes, olderUnread: transcript.olderUnread });
}

/** The attachment name for a referenced conversation. */
export function conversationFileName(title: string): string {
  return `${title.replace(/[\\/:*?"<>|\s]+/g, ' ').trim() || 'conversation'}.md`;
}
