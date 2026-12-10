import { buildCapabilitySuggestions, capabilityCatalogsPending, type CapabilitySuggestion } from '@todex/protocol/capabilityCatalog';
import {
  buildAgentReferenceSuggestions,
  buildAppReferenceSuggestions,
  buildCapabilityReferenceSuggestions,
  buildChatReferenceSuggestions,
  buildReferenceTypeSuggestions,
  buildSshReferenceSuggestions,
  referenceMenuState,
  type ReferenceSuggestion,
  type ReferenceType,
} from '@todex/protocol/referenceMenu';
import { findCapabilityHashTrigger, insertCapabilityReference } from '@todex/protocol/todex';
import type { ProviderCommandDescriptor, ProviderKind } from '@todex/protocol/v2';
import { useEffect, useState } from 'react';
import { useT, type MessageKey } from '../../i18n';
import { commandCatalog, conversationList, referenceSources } from '../../session';
import {
  entrySearch,
  findMentionTrigger,
  insertMention,
  isSkillSelected,
  searchMentionEntries,
  slashCommandQuery,
  slashSuggestions,
  toggleSkill,
  type SelectedSkill,
} from '../../session/composerSuggestions';
import type { ConversationItem } from '../../session/conversations';
import { describePiCommands } from '../../session/slashCommands';
import { links } from '../../session/links';
import { capabilityScope, referencableConversation } from '../../session/referenceSources';
import { useStore } from '../../session/store';
import { useLinkStatus } from '../../session/useLinks';
import type { SuggestionRow } from './composer-suggestions';

const REFERENCE_TYPE_KEYS = {
  file: 'chat.referenceTypeFile',
  folder: 'chat.referenceTypeFolder',
  chat: 'chat.referenceTypeChat',
  skill: 'chat.referenceTypeSkill',
  mcp: 'chat.referenceTypeMcp',
  ssh: 'chat.referenceTypeSsh',
  app: 'chat.referenceTypeApp',
  agent: 'chat.referenceTypeAgent',
} as const satisfies Record<ReferenceType, MessageKey>;
/** Typing pauses this long before a workspace search runs. */
const ENTRY_SEARCH_DELAY_MS = 150;
const NO_CONVERSATIONS: ConversationItem[] = [];

type Trigger = { start: number; end: number; query: string };

export type SuggestionMenu = {
  label: string;
  rows: SuggestionRow[];
  /** Shown instead of rows when there are none. */
  empty: string;
  loading: boolean;
  /** A note under the rows (folders cut off by the search limit). */
  hint?: string;
};

/**
 * The composer's `/`, `@` and `#` menus (the desktop's ChatPanel suggestions):
 * `/word` lists the app's own and the agent's commands; `@` lists reference types, the
 * workspace search and, after `@type:`, files, folders, other conversations
 * (attached as Markdown), skills, MCP servers, SSH hosts, backend apps or agent presets;
 * `#` lists skills and MCP servers. Picking a skill attaches it to the next
 * prompt instead of inserting text.
 */
export function useComposerSuggestions({
  text, caret, backendId, provider, workspacePath, workspaceId, conversationId, skills, onSkillsChange, replaceText, attachConversation, onCustomAgent, clientCommands,
  fallbackCommands, trailingCommands,
}: {
  text: string;
  caret: number;
  backendId: string;
  provider: ProviderKind;
  /** Where `@` searches and catalogs are read; empty for a conversation without a workspace. */
  workspacePath: string;
  workspaceId: string;
  conversationId?: string;
  skills: readonly SelectedSkill[];
  onSkillsChange: (skills: SelectedSkill[]) => void;
  replaceText: (next: string, cursor: number) => void;
  attachConversation: (item: ConversationItem) => void;
  onCustomAgent?: (insert: (mentionText: string) => void) => void;
  /** Slash commands the app runs itself (`clientSlashCommands`), listed first. */
  clientCommands: readonly ProviderCommandDescriptor[];
  /** TodeX's own commands (`todexSlashCommands`), listed when the agent has no catalog. */
  fallbackCommands: readonly ProviderCommandDescriptor[];
  /** Listed last whatever the catalog (Pi's `/todex` commands). */
  trailingCommands: readonly ProviderCommandDescriptor[];
}): SuggestionMenu | null {
  const t = useT();
  const link = useLinkStatus(backendId);

  // `@` and `#` can both parse when one wraps the other (`@file#x`); the trigger closest to the caret wins.
  const mention = findMentionTrigger(text, caret);
  const hash = findCapabilityHashTrigger(text, caret);
  const mentionActive = Boolean(mention && (!hash || mention.start > hash.start));
  const capability = hash && !mentionActive ? hash : null;
  const reference = mention && mentionActive ? referenceMenuState(mention.query) : null;
  const referenceType = reference?.stage === 'item' ? reference.type : null;
  const referenceQuery = reference?.stage === 'item' ? reference.query : '';

  // Workspace entries back `@file:` / `@folder:`; nothing is searched before a type is chosen.
  const search = reference && workspacePath ? entrySearch(reference) : null;
  const searchKey = search ? JSON.stringify([backendId, workspacePath, search.query, search.mode]) : '';
  const [entries, setEntries] = useState<{ key: string; rows: ReferenceSuggestion[]; truncated: boolean }>({ key: '', rows: [], truncated: false });
  useEffect(() => {
    if (!search) return;
    let active = true;
    const timer = setTimeout(() => {
      const api = links.link(backendId)?.api();
      if (!api) {
        setEntries({ key: searchKey, rows: [], truncated: false });
        return;
      }
      searchMentionEntries(api, workspacePath, search)
        .then((result) => { if (active) setEntries({ key: searchKey, ...result }); })
        .catch(() => { if (active) setEntries({ key: searchKey, rows: [], truncated: false }); });
    }, ENTRY_SEARCH_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- searchKey covers `search`, a new object each render
  }, [searchKey]);
  const entryRows = search && entries.key === searchKey ? entries.rows : [];
  const searching = Boolean(search) && entries.key !== searchKey;

  // Skill and MCP catalogs: the conversation's agent leads, the rest follow.
  const providerOrder: ProviderKind[] = [provider, ...link.providers.filter((item) => item.available && item.id !== provider).map((item) => item.id)];
  const providerKey = providerOrder.join(',');
  const wantsCatalogs = Boolean(capability) || referenceType === 'skill' || referenceType === 'mcp';
  useEffect(() => {
    if (wantsCatalogs) referenceSources.ensureCapabilities(backendId, workspacePath, providerOrder);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- providerKey covers `providerOrder`, a new array each render
  }, [wantsCatalogs, backendId, workspacePath, providerKey]);
  const catalogs = useStore(referenceSources.capabilities, (all) => all[capabilityScope(backendId, workspacePath)]) ?? {};
  // Without a workspace there is nothing to read, so nothing stays pending.
  const catalogsPending = Boolean(workspacePath) && capabilityCatalogsPending(catalogs, providerOrder);
  const isSkillAttached = (skill: Parameters<typeof isSkillSelected>[1]) => isSkillSelected(skills, skill);

  useEffect(() => {
    if (referenceType === 'ssh') referenceSources.ensureSshHosts(backendId);
    // `@chat:` lists the workspace's conversations by title.
    if (referenceType === 'chat') conversationList.wantTitles(backendId);
    if (referenceType === 'app') referenceSources.ensureApps(backendId);
    if (referenceType === 'agent') referenceSources.ensureAgentPresets(backendId);
  }, [referenceType, backendId]);
  const sshHosts = useStore(referenceSources.sshHosts, (all) => all[backendId]);
  const hostApps = useStore(referenceSources.apps, (all) => all[backendId]);
  const agentPresets = useStore(referenceSources.agentPresets, (all) => all[backendId]);
  // Only `@chat:` lists conversations: otherwise every list change (each frame of a running turn) would render the composer.
  const conversations = useStore(conversationList.byBackend, (all) => (referenceType === 'chat' ? all[backendId]?.conversations : undefined)) ?? NO_CONVERSATIONS;

  // `/word` alone: the agent's prompt commands (Pi's catalog follows its session).
  useEffect(() => {
    void commandCatalog.refresh(backendId, provider, workspacePath, conversationId);
  }, [backendId, provider, workspacePath, conversationId]);
  useStore(commandCatalog.live);
  const slashQuery = slashCommandQuery(text);
  // Pi's rows carry their compatibility label (the desktop's menu).
  const catalog = slashQuery === null ? [] : commandCatalog.commands(backendId, provider, conversationId);
  const commands = slashQuery === null ? []
    : slashSuggestions(provider === 'pi' ? describePiCommands(catalog) : catalog, slashQuery, clientCommands, fallbackCommands, trailingCommands);

  /** Shared by the `#` list and `@skill:` / `@mcp:`; `trigger` is the text it replaces. */
  const applyCapability = (item: CapabilitySuggestion, trigger: Trigger) => {
    if (item.kind === 'skill') {
      // The skill becomes a chip, so the trigger text is dropped instead of sent.
      onSkillsChange(toggleSkill(skills, item.skill, item.provider));
      replaceText(insertCapabilityReference(text, trigger, ''), trigger.start);
      return;
    }
    const insert = `#${item.name} `;
    replaceText(insertCapabilityReference(text, trigger, insert), trigger.start + insert.length);
  };
  const capabilityDescription = (item: CapabilitySuggestion) => item.kind === 'skill'
    ? `Skill${item.attached ? ` · ${t('chat.capabilityAttached')}` : ''}${item.description ? ` · ${item.description}` : ''}`
    : `MCP${item.description ? ` · ${item.description}` : ''}`;

  if (commands.length) {
    return {
      label: t('chat.commandSuggestions'),
      empty: '',
      loading: false,
      rows: commands.map((command) => ({
        id: `command:${command.name}`,
        title: `/${command.name}${command.argumentHint ? ` ${command.argumentHint}` : ''}`,
        description: command.description,
        onPress: () => {
          const next = `/${command.name} `;
          replaceText(next, next.length);
        },
      })),
    };
  }

  if (capability) {
    const items = buildCapabilitySuggestions(catalogs, providerOrder, capability.query, { isSkillAttached });
    return {
      label: t('chat.capabilitySuggestions'),
      empty: catalogsPending ? t('chat.loadingCapabilities') : t('chat.noCapabilities'),
      loading: catalogsPending,
      rows: items.map((item) => ({ id: item.id, title: item.name, description: capabilityDescription(item), onPress: () => applyCapability(item, capability) })),
    };
  }

  if (!mention || !reference) return null;
  const references: ReferenceSuggestion[] = reference.stage === 'type'
    ? buildReferenceTypeSuggestions(reference.prefix, (type) => t(REFERENCE_TYPE_KEYS[type]))
    : referenceType === 'chat'
      ? buildChatReferenceSuggestions(
        referenceQuery,
        conversations.filter(referencableConversation).map((item) => ({ id: item.id, workspaceId: item.workspaceId, title: item.title ?? '' })),
        workspaceId,
        conversationId ?? '',
        t('chat.newConversation'))
      : referenceType === 'skill' || referenceType === 'mcp'
        ? buildCapabilityReferenceSuggestions(buildCapabilitySuggestions(catalogs, providerOrder, referenceQuery, { limit: 100, isSkillAttached }), referenceType)
        : referenceType === 'ssh'
          ? buildSshReferenceSuggestions(referenceQuery, sshHosts ?? [])
          : referenceType === 'app'
            ? buildAppReferenceSuggestions(referenceQuery, hostApps?.apps ?? [], (app) => (app.running ? `${app.id} · ${t('chat.appRunning')}` : app.id))
            : referenceType === 'agent'
              ? buildAgentReferenceSuggestions(referenceQuery, agentPresets?.presets ?? [])
              : entryRows;
  const loading = referenceType === 'skill' || referenceType === 'mcp' ? catalogsPending
    : referenceType === 'ssh' ? sshHosts === undefined
      : referenceType === 'app' ? hostApps === undefined
        : referenceType === 'agent' ? agentPresets === undefined
          : searching;
  const empty = reference.stage === 'type' ? t('chat.noReferenceTypes')
    : referenceType === 'chat' ? t('chat.noChatSuggestions')
    : referenceType === 'skill' || referenceType === 'mcp' ? (catalogsPending ? t('chat.loadingCapabilities') : t('chat.noCapabilities'))
      : referenceType === 'ssh' ? (sshHosts === undefined ? t('chat.loadingSshHosts') : t('chat.noSshSuggestions'))
        : referenceType === 'app'
          ? (hostApps === undefined ? t('chat.loadingApps')
            : hostApps.empty === 'off' ? t('chat.appsComputerUseOff')
              : hostApps.empty === 'unsupported' ? t('chat.appsUnsupported')
                : hostApps.empty === 'failed' ? t('chat.appsLoadFailed') : t('chat.noAppSuggestions'))
          : referenceType === 'agent'
            ? (agentPresets === undefined ? t('chat.loadingAgentPresets')
              : agentPresets.empty === 'unsupported' ? t('chat.agentPresetsUnsupported')
                : agentPresets.empty === 'failed' ? t('chat.agentPresetsLoadFailed')
                  : agentPresets.presets.length ? t('chat.noAgentSuggestions') : t('chat.noAgentPresets'))
          : searching ? t('chat.searchingFiles')
            : referenceType === 'folder' ? t('chat.noFolderSuggestions') : t('chat.noFileSuggestions');
  const customQuery = referenceQuery.trim().toLowerCase();
  const customTitle = t('chat.customAgent');
  const showCustomAgent = referenceType === 'agent'
    && Boolean(onCustomAgent)
    && (!customQuery || 'custom'.includes(customQuery) || customTitle.toLowerCase().includes(customQuery));
  const customAgentRow: SuggestionRow[] = showCustomAgent && onCustomAgent
    ? [{
      id: 'agent:custom',
      title: customTitle,
      description: t('chat.customAgentHint'),
      onPress: () => onCustomAgent((mentionText) => {
        const added = `${mentionText} `;
        replaceText(insertMention(text, mention, added), mention.start + added.length);
      }),
    }]
    : [];

  return {
    label: t('chat.referenceSuggestions'),
    empty,
    loading,
    ...(referenceType === 'folder' && entryRows.length && entries.truncated ? { hint: t('chat.folderSearchHint') } : {}),
    rows: [
      ...customAgentRow,
      ...references.map((row) => ({
        id: row.id,
        title: row.label,
        description: row.description,
        onPress: () => {
          const { action } = row;
          if (action.kind === 'capability') {
            applyCapability(action.item, mention);
            return;
          }
          if (action.kind === 'conversation') {
            // The trigger goes; the conversation arrives as a Markdown attachment.
            replaceText(insertMention(text, mention, ''), mention.start);
            const item = conversations.find((entry) => entry.id === action.conversationId);
            if (item) attachConversation(item);
            return;
          }
          replaceText(insertMention(text, mention, action.text), mention.start + action.text.length);
        },
      })),
    ],
  };
}
