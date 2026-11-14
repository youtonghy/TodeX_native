import type { ProviderKind } from '@todex/protocol/v2';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { useT } from '../../i18n';
import type { ChatSession } from '../../session/chat';
import {
  buildGitAgentPrompt, buildGitFailurePrompt, GIT_ACTION_GROUPS, gitAction, PR_VIEW_ACTIONS, type GitActionGroupId, type GitActionId,
} from '../../session/gitActions';
import { GitPanel } from '../../session/gitPanel';
import { links } from '../../session/links';
import { useStore } from '../../session/store';
import { useLinkStatus } from '../../session/useLinks';
import { usePromptOptions } from '../chat/use-prompt-options';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { Icon } from '../icon';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { SafeAreaView } from '../safe-area-view';
import { SearchInput } from '../search-input';
import { Tag } from '../tag';
import { Button } from '../ui/button';
import { Heading } from '../ui/heading';
import { Spinner } from '../ui/spinner';
import { Tabs, TabsTrigger, TabsTriggerText } from '../ui/tabs';
import { Text } from '../ui/text';
import { useThemeColors } from '../use-theme-colors';
import { GitActionView } from './git-action-view';
import { GitOverview } from './git-overview';

export type GitSheetProps = {
  visible: boolean;
  onClose: () => void;
  backendId: string;
  workspacePath: string;
  workspaceName: string;
  provider: ProviderKind;
  conversationTitle: string;
  /** The conversation the agent actions go to. */
  session: ChatSession;
  /** A turn runs or waits for a permission: writes and agent actions wait. */
  running: boolean;
};

/**
 * The desktop's Git menu (`GitActionsModal`) as a page sheet over the chat:
 * a status tab and the action list; a direct action opens its view, an agent
 * action sends the desktop's prompt to this conversation.
 */
export function GitSheet(props: GitSheetProps) {
  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={props.onClose}>
      {props.visible ? <GitContent {...props} /> : null}
    </Modal>
  );
}

function GitContent({ onClose, backendId, workspacePath, workspaceName, provider, conversationTitle, session, running }: GitSheetProps) {
  const t = useT();
  const notify = useNotify();
  const link = useLinkStatus(backendId);
  const connected = link.phase === 'open';
  const { sendOptions, missingPermission } = usePromptOptions(backendId, provider);
  const chat = useStore(session.state);
  const [panel] = useState(() => new GitPanel(`${backendId}:${workspacePath}`, workspacePath, workspaceName, {
    fetcher: () => {
      const handle = links.link(backendId);
      return handle ? (request) => handle.fetch(request) : null;
    },
  }));
  const state = useStore(panel.state);
  const [tab, setTab] = useState<'status' | 'operations'>('status');
  const [view, setView] = useState<GitActionId | null>(null);
  const [query, setQuery] = useState('');
  const [choosingRepo, setChoosingRepo] = useState(false);
  const [sending, setSending] = useState<GitActionId | null>(null);
  const [sendError, setSendError] = useState('');
  const list = useRef<ScrollViewInstance>(null);
  const groupOffsets = useRef(new Map<GitActionGroupId, number>());
  const [foreground] = useThemeColors(['text-secondary']);

  useEffect(() => {
    if (connected) void panel.load();
    return () => panel.dispose();
  }, [panel, connected]);

  const unavailable = !connected || !chat.conversationId;
  const writingBlocked = unavailable || running || chat.sending;

  const sendToAgent = async (id: GitActionId, failed = false) => {
    if (sending || unavailable || running) return;
    if (missingPermission) {
      setSendError(t('sess.permissionSelectRequired'));
      return;
    }
    const context = { workspacePath: state.repoPath, workspaceName };
    const prompt = failed && state.failure ? buildGitFailurePrompt(context, state.failure) : buildGitAgentPrompt(id, context);
    setSending(id);
    setSendError('');
    const sent = await session.send(prompt, sendOptions);
    setSending(null);
    if (!sent) {
      setSendError(session.state.get().error || t('git.sendFailed'));
      return;
    }
    onClose();
    notify({ status: 'success', title: t('git.sentToAgent') });
  };

  const choose = (id: GitActionId) => {
    if (gitAction(id)?.mode === 'agent') {
      void sendToAgent(id);
      return;
    }
    panel.resetAction();
    setView(id);
    if (PR_VIEW_ACTIONS.has(id)) void panel.refresh('pullRequest');
    else if (id === 'init' || id === 'push') void panel.run(id, { action: id }, 'workspace', writingBlocked);
    else void panel.refresh('workspace');
  };

  const jump = (group: GitActionGroupId) => {
    setTab('operations');
    setQuery('');
    // The list lays out after the tab switch; scroll once its sections are measured.
    requestAnimationFrame(() => list.current?.scrollTo({ y: groupOffsets.current.get(group) ?? 0, animated: true }));
  };

  const needle = query.trim().toLowerCase();
  const groups = useMemo(() => GIT_ACTION_GROUPS.map((group) => ({
    ...group,
    actions: group.actions.filter((action) => !needle || [t(action.title), t(action.description), action.id].some((text) => text.toLowerCase().includes(needle))),
  })).filter((group) => group.actions.length), [needle, t]);

  const selectedRepo = state.repoOptions.find((repo) => repo.path === state.repoPath);
  const status = state.status.data;
  const changedFiles = status?.initialized ? status.changedFiles : 0;
  const viewTitle = view ? gitAction(view)?.title : undefined;

  return (
    <SafeAreaView edges={['bottom']} className="flex-1 bg-background-full">
      <View className="flex-row items-start gap-3 px-4 pt-4 pb-2">
        {view ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('git.backToMenu')} isDisabled={Boolean(state.pending)} onPress={() => { setView(null); panel.resetAction(); }}>
            <Icon name="chevron-back" size={20} className="text-foreground-icon-primary" />
          </Button>
        ) : null}
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            {view ? null : <Icon name="logo-github" size={20} className="text-foreground-icon-primary" />}
            <Heading size="md" numberOfLines={1} className="shrink">{viewTitle ? t(viewTitle) : t('git.operations')}</Heading>
          </View>
          {view ? null : <Text variant="body-2" weight="medium" numberOfLines={1}>{workspaceName || t('git.noWorkspace')}</Text>}
          <Text variant="caption-1" tone="secondary" numberOfLines={1} ellipsizeMode="middle">{view ? state.repoPath : workspacePath}</Text>
        </View>
        {view ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('git.refreshStatus')} isDisabled={Boolean(state.pending)} onPress={() => { void panel.refresh(PR_VIEW_ACTIONS.has(view) ? 'pullRequest' : 'workspace'); }}>
            <Icon name="refresh" size={18} className="text-foreground-icon-secondary" />
          </Button>
        ) : null}
        <Button size="icon" variant="ghost" accessibilityLabel={t('git.closeOperations')} onPress={onClose}>
          <Icon name="close" size={20} className="text-foreground-icon-secondary" />
        </Button>
      </View>

      {!view && state.repoOptions.length > 1 ? (
        <View className="px-4 pb-2">
          <Pressable
            onPress={() => setChoosingRepo((open) => !open)}
            accessibilityRole="button"
            accessibilityLabel={t('git.selectRepository')}
            accessibilityState={{ expanded: choosingRepo }}
            className="flex-row items-center gap-2 rounded-xl bg-background-secondary-default px-3 py-2.5 active:bg-background-secondary-hover"
          >
            <Icon name="git-network-outline" size={16} className="text-foreground-icon-secondary" />
            <Text variant="body-2" weight="medium" numberOfLines={1} className="flex-1">
              {selectedRepo ? `${selectedRepo.name}${selectedRepo.uninitialized ? ` · ${t('git.repoUninitialized')}` : selectedRepo.containing ? ` · ${t('git.containingRepo')}` : ''}` : state.repoPath}
            </Text>
            <Icon name={choosingRepo ? 'chevron-up' : 'chevron-down'} size={16} className="text-foreground-icon-secondary" />
          </Pressable>
          {choosingRepo ? (
            <View className="mt-1 overflow-hidden rounded-2xl bg-background-secondary-default">
              {state.repoOptions.map((repo) => (
                <Pressable
                  key={repo.path}
                  onPress={() => { setChoosingRepo(false); void panel.selectRepo(repo.path); }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: repo.path === state.repoPath }}
                  className={`gap-0.5 px-3.5 py-2.5 active:bg-background-secondary-hover ${repo.path === state.repoPath ? 'bg-background-tertiary-default' : ''}`}
                >
                  <Text variant="body-2" weight="medium" numberOfLines={1}>{repo.name}{repo.uninitialized ? ` · ${t('git.repoUninitialized')}` : repo.containing ? ` · ${t('git.containingRepo')}` : ''}</Text>
                  <Text variant="caption-1" tone="secondary" numberOfLines={1}>
                    {repo.uninitialized || repo.error ? repo.error || repo.path : `${repo.branch || t('git.noCommitDetached')} · ${t('git.changedFiles', { count: repo.changedFiles })} +${repo.additions} −${repo.deletions}`}
                  </Text>
                </Pressable>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}

      {!connected ? <View className="px-4 pb-2"><Notice status="warning" description={t('git.notConnected')} /></View> : null}

      {view ? (
        <ScrollView className="flex-1" contentContainerClassName="px-4 pb-8 pt-2" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          <GitActionView
            key={`${view}:${state.repoPath}`}
            view={view}
            panel={panel}
            state={state}
            writingBlocked={writingBlocked}
            unavailable={unavailable || running}
            onChoose={choose}
            onHandToAgent={(id) => { void sendToAgent(id, id === state.failure?.id); }}
          />
          {sendError ? <View className="pt-3"><Notice status="danger" description={sendError} /></View> : null}
        </ScrollView>
      ) : (
        <>
          <View className="px-4 pb-2">
            <Tabs variant="pill" value={tab} onValueChange={(next) => setTab(next === 'operations' ? 'operations' : 'status')}>
              <TabsTrigger value="status" className="flex-1">
                <Icon name="pulse-outline" size={14} className="text-foreground-icon-primary" />
                <TabsTriggerText>{t('git.tabStatus')}</TabsTriggerText>
                {changedFiles ? <Tag>{String(changedFiles)}</Tag> : null}
              </TabsTrigger>
              <TabsTrigger value="operations" className="flex-1">
                <Icon name="flash-outline" size={14} className="text-foreground-icon-primary" />
                <TabsTriggerText>{t('git.tabOperations')}</TabsTriggerText>
              </TabsTrigger>
            </Tabs>
          </View>
          {tab === 'status' ? (
            <ScrollView className="flex-1" contentContainerClassName="px-4 pb-8">
              <GitOverview panel={panel} state={state} onJump={jump} />
            </ScrollView>
          ) : (
            <View className="flex-1">
              <View className="gap-2 px-4 pb-2">
                <View className="flex-row items-center gap-2">
                  <ProviderIcon provider={provider} color={foreground} size={16} />
                  <Text variant="caption-1" tone="secondary" numberOfLines={1} className="flex-1">{t('git.sendTo', { provider: link.providers.find((item) => item.id === provider)?.displayName || provider, title: conversationTitle })}</Text>
                </View>
                {status?.initialized ? (
                  <View className="flex-row flex-wrap gap-1.5">
                    <Tag>{status.branch || t('git.detachedHead')}</Tag>
                    {status.changedFiles ? <Tag tone="warning">{t('git.changedFiles', { count: status.changedFiles })}</Tag> : <Tag tone="success">{t('git.cleanTree')}</Tag>}
                    {status.ahead ? <Tag tone="warning">{`↑ ${status.ahead}`}</Tag> : null}
                    {state.pullRequest.data?.pullRequest ? <Tag tone="accent">{`#${state.pullRequest.data.pullRequest.number}`}</Tag> : null}
                  </View>
                ) : null}
                {running ? <Notice description={t('git.writingBlocked')} /> : null}
                {sendError ? <Notice status="danger" description={sendError} /> : null}
                <SearchInput value={query} onChangeText={setQuery} placeholder={t('git.searchPlaceholder')} />
              </View>
              <ScrollView ref={list} className="flex-1" contentContainerClassName="px-3 pb-8" keyboardShouldPersistTaps="handled">
                {groups.length ? groups.map((group) => (
                  <View key={group.id} className="pb-3" onLayout={(event) => groupOffsets.current.set(group.id, event.nativeEvent.layout.y)}>
                    <Text variant="caption-1" weight="medium" tone="secondary" className="px-2 pt-2 pb-1">{t(group.title)}</Text>
                    <View className="overflow-hidden rounded-2xl bg-background-secondary-default">
                      {group.actions.map((action) => {
                        const disabled = unavailable || Boolean(sending) || (action.mode === 'agent' && running) || (writingBlocked && (action.id === 'init' || action.id === 'push'));
                        return (
                          <Pressable
                            key={action.id}
                            onPress={() => choose(action.id)}
                            disabled={disabled}
                            accessibilityRole="button"
                            accessibilityState={{ disabled }}
                            className={`min-h-13 flex-row items-center gap-3 px-3.5 py-2.5 active:bg-background-secondary-hover web:hover:bg-background-secondary-hover ${disabled ? 'opacity-40' : ''}`}
                          >
                            <Icon
                              name={group.id.startsWith('pr') || group.id === 'pull-requests' ? 'git-pull-request-outline' : action.id === 'push' || action.id === 'commit-and-push' ? 'cloud-upload-outline' : group.id === 'worktrees' ? 'layers-outline' : group.id === 'branches' ? 'git-branch-outline' : 'git-commit-outline'}
                              size={18}
                              className="text-foreground-icon-secondary"
                            />
                            <View className="min-w-0 flex-1 gap-0.5">
                              <Text variant="body-2" weight="regular">{t(action.title)}</Text>
                              <Text variant="caption-1" tone="secondary">{t(action.description)} · {action.mode === 'agent' ? 'Agent' : t('git.modeDirect')}</Text>
                            </View>
                            {sending === action.id ? <Spinner size="small" /> : <Icon name="chevron-forward" size={16} className="text-foreground-icon-secondary" />}
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                )) : <Text variant="body-2" tone="secondary" className="py-8 text-center">{t('git.noMatch')}</Text>}
              </ScrollView>
            </View>
          )}
        </>
      )}
    </SafeAreaView>
  );
}
