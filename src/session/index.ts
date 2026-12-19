import { AgentBrowserWatches } from './agentBrowser';
import { refreshAfterAgentProviderChange as restartAgentProviderAfterChange, type AccountsNotice } from './agentProviders';
import { claudeRegionCapability } from './claudeRegion';
import type { ManagedProviderAgent } from '@todex/protocol/v2';
import { BackgroundLink } from '../../modules/background-link';
import { t } from '../i18n';
import { configureNotifications, devicePresenter } from '../platform/notifications';
import { liveActivityPresenter } from '../platform/liveActivity';
import { BackgroundLinkController } from './backgroundLink';
import { backends, isListed, isPaired } from './backends';
import { openChatSessions } from './chat';
import { composerMemory } from './composerDrafts';
import { WorkspaceEditor } from './workspaces';
import { WorktreeOpener } from './gitWorktree';
import { CommandCatalog } from './composerSuggestions';
import { ConversationActions } from './conversationActions';
import { ConversationList } from './conversations';
import { ConversationTextIndex } from './conversationSearch';
import { HistoryTailCache } from './historyCache';
import { runtimeCache } from './runtimeCache';
import { workbenchCache } from './workbenchCache';
import { HistoryKeys } from './historyKeys';
import { historyCacheFiles } from '../platform/historyCacheStore';
import { keyValueStore } from '../platform/storage';
import { AppState, Platform } from 'react-native';
import { KanbanTasks } from './kanbanTasks';
import { links } from './links';
import { MeshGroups, defaultMeshStorage } from './meshGroups';
import { beginDevicePairing } from '@todex/protocol/devicePairing';
import { defaultDeviceName } from '../platform/device';
import { nativeFetch } from '../platform/fetch';
import { ModelCatalog } from './models';
import { LiveActivityService } from './liveActivity';
import { NotificationService } from './notifications';
import { notificationFeed } from './notificationFeed';
import { preferences } from './preferences';
import { pushChannel } from './pushChannel';
import { capabilityScope, exportConversationMarkdown, ReferenceSources } from './referenceSources';
import { LiveTranscripts } from './liveTranscripts';
import { uploadPromptFile } from './uploads';
import { textSource } from '../platform/attachments';
import { smartWorkMode } from './smartWorkMode';
import { SshHosts, SshTerminalList } from './sshHosts';
import { SshLogins } from './sshLogin';
import { Terminals } from './terminals';
import { UsageLog } from './usageLog';
import { SentAttachmentReceipts, receiptScope } from './sentAttachments';
import { ConversationWarmer } from './conversationWarm';
import { PrivateStorageReader } from './privateStorage';
import { arrangeDurations, ArrangeScheduler } from './arrange';
import { taskScheduleDrafts } from './scheduleConfig';
import { perfMark, perfTime } from '../dev/jsBlockProbe';

/** The app's history keys, following the app's links. */
export const historyKeys = new HistoryKeys(links);
/**
 * Conversation history kept on this device as the backend sent it
 * (ciphertext), so lists and conversations open before the backend answers.
 * The web build keeps none, as on the desktop's web target.
 */
export const historyCache: HistoryTailCache | null = Platform.OS === 'web' ? null : new HistoryTailCache(historyCacheFiles, keyValueStore);
if (historyCache) {
  historyKeys.setCache(historyCache);
  // Tails are kept under this device's recipient id, which the decryptor derives from the seed.
  historyCache.setRecipientResolver(async (backendId) => (await historyKeys.decryptor(backendId)).recipientIds[0]);
}
/** Workspaces and conversations of every backend. */
// Titles are decrypted once something shows them (rows on screen, home, search): most sit folded away.
export const conversationList = new ConversationList(links, historyKeys, undefined, undefined, { lazyTitles: true, ...(historyCache ? { cache: historyCache } : {}) });
/**
 * Message text of the chats opened in this run, for the conversation list's
 * search: in memory only, never written anywhere, private conversations left
 * out (and any conversation the list does not know yet).
 */
export const conversationTextIndex = new ConversationTextIndex({
  sessions: openChatSessions,
  excluded: (backendId, conversationId) => conversationList.find(backendId, conversationId)?.ephemeral !== false,
});

/** The backend client of a connected link; rejects when it is not connected. */
function connectedApi(backendId: string) {
  const api = links.link(backendId)?.api();
  if (!api) throw new Error(t('conversations.notConnected'));
  return api;
}

/** The chat open here that shows `conversationId`, if any. */
function openChat(backendId: string, conversationId: string) {
  return openChatSessions.get().find((session) => session.backendId === backendId && session.state.get().conversationId === conversationId);
}

/**
 * Side chats reading another conversation through a live transcript file
 * (the desktop's `liveTranscripts`): exported and decrypted here, uploaded
 * once and replaced in place as the source moves on.
 */
export const liveTranscripts: LiveTranscripts = new LiveTranscripts({
  find: (backendId, conversationId) => conversationList.find(backendId, conversationId),
  // The list follows only subscribed conversations live: an open chat's
  // runtime is current, anything else is read again first.
  sourceSequence: async (backendId, conversationId) => {
    const runtime = openChat(backendId, conversationId)?.state.get().runtime;
    if (!runtime) await conversationList.refresh(backendId);
    const listed = conversationList.find(backendId, conversationId)?.lastSequence ?? 0;
    return Math.max(listed, runtime?.appliedSequence ?? 0);
  },
  exportMarkdown: async (backendId, source, maxBytes) => {
    const since = performance.now();
    try {
      return await exportConversationMarkdown(connectedApi(backendId), await historyKeys.decryptor(backendId), source, maxBytes);
    } finally {
      perfMark('live transcript export', since);
    }
  },
  upload: (backendId, name, markdown) => uploadPromptFile(connectedApi(backendId), textSource(name, markdown)),
  replace: (backendId, upload, markdown) => connectedApi(backendId).replacePromptUpload(upload.uploadId, upload.name, new TextEncoder().encode(markdown)),
  canReplace: (backendId) => links.statuses.get()[backendId]?.version?.uploadReplace === 1,
  refreshable: (backendId, sideId) => openChat(backendId, sideId) !== undefined && liveTranscripts.isVisible(backendId, sideId),
});

/** Rename, delete, fork and pin. */
export const conversationActions = new ConversationActions(links, conversationList, {
  onRemove: (backendId, conversationId) => {
    smartWorkMode.clearConversation(backendId, conversationId);
    composerMemory.drop(backendId, conversationId);
    liveTranscripts.forget(backendId, conversationId);
    conversationTextIndex.forget(backendId, conversationId);
    sentAttachments.forget(new Set([receiptScope(backendId, conversationId)]));
    notificationFeed.forgetConversation(backendId, conversationId);
    runtimeCache.forgetConversation(backendId, conversationId);
  },
  onFork: (backendId, sourceId, forkedId, lastSequence) => smartWorkMode.forkConversation(backendId, sourceId, forkedId, lastSequence),
});
/** Workspaces created, edited, grouped and deleted from the phone; the list reads them again after each change. */
export const workspaceEditor = new WorkspaceEditor(links, (backendId) => { void conversationList.refresh(backendId); });
/** Opens a Git worktree as a workspace of its own (the Git sheet's "Switch worktree" and a created worktree). */
export const worktreeOpener = new WorktreeOpener({ list: conversationList, editor: workspaceEditor });
/** Model catalogs and the remembered model / effort per backend and agent. */
export const modelCatalog = new ModelCatalog(links);
/** Agent slash-command catalogs per backend and agent. */
export const commandCatalog = new CommandCatalog(links);
/** What the composer's `@` and `#` menus list besides workspace files. */
export const referenceSources = new ReferenceSources(links);
/** The plan board's tasks per backend, synced with `/v2/kanban/tasks`. */
export const kanbanTasks = new KanbanTasks(links);
/** The workbench's terminals, running in each backend's PTY. */
export const terminals = new Terminals({
  send: (backendId, type, payload) => links.send(backendId, type, payload),
  tenantId: (backendId) => links.tenantId(backendId),
  listen: (events) => links.listen(events),
  shellIntegration: () => preferences.state.get().terminalShellIntegration,
});

/** Live views of the agents' browser tabs. */
export const agentBrowser = new AgentBrowserWatches({
  send: (backendId, type, payload, idPrefix) => links.send(backendId, type, payload, idPrefix),
  listen: (events) => links.listen(events),
});

/** The logins agents' SSH commands wait on in the open conversations. */
export const sshLogins = new SshLogins({
  answer: (backendId, host, input) => {
    const api = links.link(backendId)?.api();
    if (!api) return Promise.reject(new Error(t('history.notConnected')));
    return api.answerSshLogin(host, input);
  },
});

/** The SSH hosts of each backend, for the terminal page. */
export const sshHosts = new SshHosts((backendId) => links.link(backendId)?.api() ?? null);
/** This client's SSH terminals per backend. */
export const sshTerminalList = new SshTerminalList();

/** Device groups (TodeX_backend docs/mesh-v1.md): their nodes become backend profiles. */
export const meshGroups = new MeshGroups({
  backends,
  links,
  history: historyKeys,
  storage: defaultMeshStorage,
  begin: (serverUrl, deviceName, device, signal, options) => beginDevicePairing(serverUrl, deviceName, device, signal, { fetchImpl: nativeFetch, ...options }),
  deviceName: defaultDeviceName,
  fetchImpl: nativeFetch,
  now: () => Date.now(),
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
});

/** Token usage of the conversations opened on this device, for the home page. */
export const usageLog = new UsageLog();
/** Attachments shown under sent messages (the desktop's sent attachment receipts; ids only on the device). */
export const sentAttachments = new SentAttachmentReceipts(keyValueStore);

/** Starts the open conversation's agent before its first prompt (`conversation.warm`, the desktop's warm effect). */
export const conversationWarmer = new ConversationWarmer({ send: (backendId, type, payload, idPrefix) => links.send(backendId, type, payload, idPrefix) });

/** Refreshes models and restarts idle connections for `agent` on `backendId` after saving account changes. */
export function refreshAfterAgentProviderChange(
  backendId: string,
  agent: ManagedProviderAgent,
  notify: (notice: AccountsNotice) => void,
) {
  return restartAgentProviderAfterChange(backendId, agent, {
    invalidateModels: (id, provider) => modelCatalog.invalidate(id, provider),
    restartIdle: async (id, provider) => {
      const api = links.link(id)?.api();
      return api ? api.restartIdleAgentProvider(provider) : null;
    },
    stopConversationRuntime: async (id, conversationId) => {
      const link = links.link(id);
      if (!link) return;
      await link.request('conversation.runtime.stop', { conversationId }, 15_000);
    },
    matchingConversationIds: (id, provider) => {
      const ids = new Set<string>();
      for (const item of conversationList.byBackend.get()[id]?.conversations ?? []) {
        if (item.provider === provider) ids.add(item.id);
      }
      return [...ids];
    },
    activeConversation: (id, provider) => {
      const link = links.link(id);
      const status = link?.status.get();
      if (!status || status.phase !== 'open') return null;
      const descriptor = status.providers.find((item) => item.id === provider);
      const regionBlocked = Boolean(claudeRegionCapability(provider, status.providers));
      const conversations = conversationList.byBackend.get()[id]?.conversations ?? [];
      for (const session of openChatSessions.get()) {
        if (session.backendId !== id) continue;
        const current = session.state.get();
        if (!current.conversationId) continue;
        const listed = conversations.find((item) => item.id === current.conversationId);
        if (listed?.provider !== provider) continue;
        const busy = current.sending || current.submission !== null || Boolean(current.runtime?.activeTurnId);
        return {
          conversationId: current.conversationId,
          ephemeral: listed.ephemeral === true,
          archived: Boolean(listed.manifest.archivedAt),
          busy,
          runtimeStop: descriptor?.capabilities.runtimeStop === true,
          regionBlocked,
          linkEpoch: status.epoch,
        };
      }
      return null;
    },
    clearWarm: (id, ids) => conversationWarmer.clear(id, ids),
    warm: (id, conversationId, epoch) => { conversationWarmer.warm(id, conversationId, epoch, false); },
    notify,
  });
}

/** Whether a backend keeps private conversations' files on disk (`/v2/version`), for the private conversation notice. */
export const privateStorage = new PrivateStorageReader((backendId) => links.link(backendId));

/** Plans and manages scheduled tasks and conversations from the Schedule (`/arrange`) screen. */
export const arrangeScheduler = new ArrangeScheduler({
  links,
  conversations: conversationList,
  kanban: kanbanTasks,
  models: modelCatalog,
  openSessions: openChatSessions,
  smartWorkMode,
  drafts: taskScheduleDrafts,
  skills: (backendId, workspacePath, provider) =>
    referenceSources.capabilities.get()[capabilityScope(backendId, workspacePath)]?.[provider]?.skills?.skills,
  activeConversationId: (backendId) => {
    const sessions = openChatSessions.get();
    for (let index = sessions.length - 1; index >= 0; index -= 1) {
      const session = sessions[index];
      if (session.backendId !== backendId) continue;
      const conversationId = session.state.get().conversationId;
      if (conversationId) return conversationId;
    }
    return null;
  },
});
export { arrangeDurations, runtimeCache, taskScheduleDrafts, workbenchCache };

const pairedBackends = () => backends.state.get().profiles.filter(isPaired);

/** Device alerts for conversation events (local notifications; `pushChannel` once the backend pushes). */
export const notifications = new NotificationService({
  presenter: devicePresenter,
  preferences,
  conversations: conversationList,
  chats: openChatSessions,
  // Nodes of a group this device is leaving only take the final roster.
  backendIds: () => pairedBackends().filter(isListed).map((profile) => profile.id),
  pushChannel,
  report: (error) => console.warn('Notification failed', error),
  feed: notificationFeed,
});

/** iOS: running and waiting tasks in the Dynamic Island and on the Lock Screen. */
export const liveActivity = new LiveActivityService({
  presenter: liveActivityPresenter,
  preferences: preferences.state,
  conversations: conversationList,
  wantTitle: (backendId, conversationId) => conversationList.wantTitles(backendId, [conversationId]),
  backendName: (backendId) => backends.state.get().profiles.find((profile) => profile.id === backendId)?.name ?? '',
  listed: (backendId) => {
    const profile = backends.state.get().profiles.find((item) => item.id === backendId);
    return profile ? isListed(profile) : true;
  },
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  report: (error) => console.warn('Live Activity failed', error),
});

/** Android: keeps the links open in the background while alerts want them. */
export const backgroundLink = new BackgroundLinkController({
  service: {
    isSupported: BackgroundLink.isSupported,
    isRunning: BackgroundLink.isRunning,
    start: BackgroundLink.start,
    stop: BackgroundLink.stop,
    setBackgroundTime: BackgroundLink.setBackgroundTime,
    onStopped: (listener) => {
      const subscription = BackgroundLink.addStopListener(listener);
      return () => subscription?.remove();
    },
  },
  preferences,
  hasBackends: { get: () => pairedBackends().length > 0, subscribe: (listener) => backends.state.subscribe(listener) },
  links,
  texts: () => ({ title: t('notify.backgroundTitle'), text: t('notify.backgroundBody'), stop: t('notify.backgroundStop') }),
});

let started = false;

/** Connects the paired backends and starts the per-backend services; once, after the profiles loaded. */
export function startSession(): void {
  if (started) return;
  started = true;
  // Each step timed for the JS block probe (from 5 ms).
  perfTime('attach history keys', () => historyKeys.attach(backends));
  perfTime('attach mesh groups', () => meshGroups.attach());
  perfTime('attach conversation list', () => conversationList.attach());
  conversationTextIndex.attach();
  // Revoked, re-keyed or removed: text decrypted from the backend's history goes with its cache.
  historyKeys.onLocalHistoryDropped((backendId) => {
    conversationTextIndex.forgetBackend(backendId);
    runtimeCache.forgetBackend(backendId);
    workbenchCache.forgetBackend(backendId);
  });
  const restoreAt = performance.now();
  void conversationList.restore(backends.state.get().profiles.filter(isPaired).map((profile) => profile.id))
    .then(() => perfMark('list restored', restoreAt));
  // Changed tails are written once quiet; leaving the foreground writes them at once.
  AppState.addEventListener('change', (state) => {
    if (state !== 'active') void historyCache?.flushAll();
  });
  void liveTranscripts.hydrate();
  void sentAttachments.hydrate();
  // A source moving on (its list entry's lastSequence) refreshes the files that follow it.
  conversationList.byBackend.subscribe(() => liveTranscripts.scheduleRefresh());
  perfTime('attach model catalog', () => modelCatalog.attach());
  perfTime('attach kanban', () => kanbanTasks.attach());
  kanbanTasks.byBackend.subscribe(() => {
    for (const [backendId, tasks] of Object.entries(kanbanTasks.byBackend.get())) {
      taskScheduleDrafts.prune(backendId, tasks);
    }
  });
  perfTime('attach terminals', () => terminals.attach());
  perfTime('attach agent browser', () => agentBrowser.attach());
  perfTime('configure notifications', () => configureNotifications());
  perfTime('attach notifications', () => notifications.attach());
  // The history forgets conversations a backend no longer lists (the desktop's `forgetConversationNotifications`).
  const checkedFeedListRef = new Map<string, readonly unknown[]>();
  conversationList.byBackend.subscribe(() => {
    const feedBackends = new Set(notificationFeed.items.get().flatMap((item) => (item.conversationId && item.backendId ? [item.backendId] : [])));
    if (!feedBackends.size) return;
    for (const [backendId, data] of Object.entries(conversationList.byBackend.get())) {
      if (!feedBackends.has(backendId) || !data.loadedAt || data.fromCache) continue;
      if (checkedFeedListRef.get(backendId) === data.conversations) continue;
      checkedFeedListRef.set(backendId, data.conversations);
      notificationFeed.forgetMissing(backendId, new Set(data.conversations.map((item) => item.id)));
    }
  });
  perfTime('attach live activity', () => liveActivity.attach());
  perfTime('attach background link', () => backgroundLink.attach());
  perfTime('attach links', () => links.attach());
}
