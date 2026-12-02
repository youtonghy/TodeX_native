import type { ProviderKind } from '@todex/protocol/v2';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { useT } from '../../i18n';
import type { ChatSession } from '../../session/chat';
import { worktreeOpener } from '../../session';
import { ciSummary, type GitHubIssueItem, type GitHubListState, type GitHubRunItem } from '../../session/git';
import {
  buildGitAgentPrompt, buildGitFailurePrompt, buildGitHubItemPrompt, GIT_ACTION_GROUPS, gitAction, PR_VIEW_ACTIONS,
  type GitActionGroupId, type GitActionId, type GitPromptContext,
} from '../../session/gitActions';
import { GitHubList, loadedOpenCount } from '../../session/gitHubLists';
import { GitPanel } from '../../session/gitPanel';
import { links } from '../../session/links';
import { smartWorkMode } from '../../session/smartWorkMode';
import { useStore } from '../../session/store';
import { useLinkStatus } from '../../session/useLinks';
import { usePromptOptions } from '../chat/use-prompt-options';
import { useOpenDetail } from '../layout/use-open-detail';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { Icon, iconSource } from '../icon';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { SafeAreaView } from '../safe-area-view';
import { SearchInput } from '../search-input';
import { Tag } from '../tag';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { useThemeColors } from '../use-theme-colors';
import { GitActionView } from './git-action-view';
import { GitOverview } from './git-overview';
import { GitIssuesPanel, GitPullRequestsPanel, GitRunsPanel, issueSendKey, runSendKey } from './github-lists';
import { Button } from '@todex/beui/beui/components/button';
import { Heading, Text } from '../text';
import { Spinner } from '../spinner';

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

type SheetTab = 'status' | 'pull-requests' | 'issues' | 'runs' | 'operations';
const SHEET_TABS: readonly SheetTab[] = ['status', 'pull-requests', 'issues', 'runs', 'operations'];

/**
 * The desktop's Git menu (`GitActionsModal`) as a page sheet over the chat:
 * a status tab, the repository's GitHub pull requests, issues and CI runs,
 * and the action list; a direct action opens its view, an agent action (and
 * an issue or failed run handed over) sends the desktop's prompt to this
 * conversation.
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
  const chat = useStore(session.state);
  const { sendOptions, missingPermission, smartSkill, smartMissingSkill } = usePromptOptions(
    backendId,
    provider,
    chat.conversationId || undefined,
    workspacePath,
  );
  const [panel] = useState(() => new GitPanel(`${backendId}:${workspacePath}`, workspacePath, workspaceName, {
    fetcher: () => {
      const handle = links.link(backendId);
      return handle ? (request) => handle.fetch(request) : null;
    },
  }));
  const state = useStore(panel.state);
  // The sheet mounts per opening, so each opening reads the lists afresh (the desktop's `reloadKey`).
  const [lists] = useState(() => {
    const deps = {
      fetcher: () => {
        const handle = links.link(backendId);
        return handle ? (request: Parameters<typeof handle.fetch>[0]) => handle.fetch(request) : null;
      },
    };
    return {
      pullRequests: new GitHubList('pull-requests', deps),
      issues: new GitHubList('issues', deps),
      runs: new GitHubList('runs', deps),
      headRuns: new GitHubList('runs', deps),
    };
  });
  const [tab, setTab] = useState<SheetTab>('status');
  const [view, setView] = useState<GitActionId | null>(null);
  const [query, setQuery] = useState('');
  const [choosingRepo, setChoosingRepo] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [sendError, setSendError] = useState('');
  const [prState, setPrState] = useState<GitHubListState>('open');
  const [issueState, setIssueState] = useState<GitHubListState>('open');
  const [runScope, setRunScope] = useState<'branch' | 'all'>('branch');
  const [openingWorktree, setOpeningWorktree] = useState<string | null>(null);
  const openDetail = useOpenDetail();
  const list = useRef<ScrollViewInstance>(null);
  const groupOffsets = useRef(new Map<GitActionGroupId, number>());
  const [foreground] = useThemeColors(['muted']);

  useEffect(() => {
    if (connected) void panel.load();
    return () => panel.dispose();
  }, [panel, connected]);
  useEffect(() => () => {
    for (const list of Object.values(lists)) list.dispose();
  }, [lists]);

  // The GitHub lists load the first time their tab shows in this opening; the
  // status tab's CI line covers the latest commit and waits for the overview's
  // own reads (which end with the PR lookup) so it never competes for a read slot.
  const repoPath = state.repoPath;
  const listsEnabled = connected && !view && Boolean(state.status.data?.initialized);
  const branch = state.status.data?.branch ?? '';
  const headSha = state.commits.items[0]?.sha;
  const overviewSettled = Boolean(state.pullRequest.data || state.pullRequest.error);
  useEffect(() => {
    if (listsEnabled && tab === 'pull-requests') lists.pullRequests.show(repoPath, { state: prState });
  }, [lists, listsEnabled, tab, repoPath, prState]);
  useEffect(() => {
    if (listsEnabled && tab === 'issues') lists.issues.show(repoPath, { state: issueState });
  }, [lists, listsEnabled, tab, repoPath, issueState]);
  useEffect(() => {
    if (listsEnabled && tab === 'runs') lists.runs.show(repoPath, { branch: runScope === 'branch' && branch ? branch : undefined });
  }, [lists, listsEnabled, tab, repoPath, runScope, branch]);
  useEffect(() => {
    if (listsEnabled && tab === 'status' && overviewSettled && headSha) lists.headRuns.show(repoPath, { headSha });
  }, [lists, listsEnabled, tab, repoPath, overviewSettled, headSha]);
  const headRuns = useStore(lists.headRuns.state);
  const prCount = useStore(lists.pullRequests.state, (list) => loadedOpenCount(list, prState));
  const issueCount = useStore(lists.issues.state, (list) => loadedOpenCount(list, issueState));
  const ci = headSha && headRuns.initialized && !headRuns.error ? ciSummary(headRuns.items) : null;

  const unavailable = !connected || !chat.conversationId;
  const writingBlocked = unavailable || running || chat.sending;
  // Agent sends wait while the conversation runs, as the action list's agent actions do.
  const agentBlocked = unavailable || running || Boolean(sending);

  const sendToAgent = (id: GitActionId, failed = false) => {
    const failure = failed ? state.failure : null;
    void deliver(id, (context) => (failure ? buildGitFailurePrompt(context, failure) : buildGitAgentPrompt(id, context)));
  };
  const handIssue = (issue: GitHubIssueItem) => {
    void deliver(issueSendKey(issue), (context) => buildGitHubItemPrompt({ kind: 'issue', number: issue.number, title: issue.title, url: issue.url }, context));
  };
  const fixRun = (run: GitHubRunItem) => {
    void deliver(runSendKey(run), (context) => buildGitHubItemPrompt({
      kind: 'run', id: run.id, runNumber: run.runNumber, workflow: run.workflow, title: run.title, branch: run.branch, headSha: run.headSha, url: run.url,
    }, context));
  };

  /** Sends a prompt built for the selected repository with the composer's model and modes (the desktop's `deliver`). */
  const deliver = async (key: string, build: (context: GitPromptContext) => string) => {
    if (sending || unavailable || running) return;
    if (missingPermission) {
      setSendError(t('sess.permissionSelectRequired'));
      return;
    }
    if (smartMissingSkill && chat.conversationId && smartWorkMode.warnMissingSkillOnce(backendId, chat.conversationId, smartMissingSkill)) {
      notify({ status: 'warning', title: t('smart.skillMissing', { skill: smartMissingSkill }) });
    }
    let prompt: string;
    try {
      prompt = build({ workspacePath: state.repoPath, workspaceName });
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : t('git.sendFailed'));
      return;
    }
    setSending(key);
    setSendError('');
    const result = await session.send(prompt, { ...sendOptions, ...(smartSkill ? { skills: [smartSkill] } : {}) });
    setSending(null);
    if (result === 'refused') {
      setSendError(session.state.get().error || t('git.sendFailed'));
      return;
    }
    onClose();
    // An unconfirmed send is not claimed as sent: the chat's run-status card settles it.
    if (result === 'unknown') notify({ status: 'warning', title: t('runStatus.unknown'), description: t('runStatus.unknownHint') });
    else notify({ status: 'success', title: t('git.sentToAgent') });
  };

  /**
   * Opens a worktree as a workspace of its own on this backend and goes there
   * (the desktop's `openGitWorktree`): its latest conversation, else a new one
   * with this conversation's agent.
   */
  const openWorktree = (path: string, created: boolean) => {
    if (openingWorktree) return;
    setOpeningWorktree(path);
    setSendError('');
    worktreeOpener.open(backendId, path).then((target) => {
      onClose();
      openDetail(target.conversationId
        ? { pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: target.conversationId } }
        : { pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: 'new', workspaceId: target.workspaceId, provider } });
      if (created) notify({ status: 'success', title: t('git.worktreeOpened') });
    }, (cause: unknown) => {
      setOpeningWorktree(null);
      setSendError(cause instanceof Error && cause.message ? cause.message : t('sess.worktreeInvalid'));
    });
  };

  const choose = (id: GitActionId) => {
    if (gitAction(id)?.mode === 'agent') {
      sendToAgent(id);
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
    <SafeAreaView edges={['bottom']} className="flex-1 bg-background">
      <View className="flex-row items-start gap-3 px-4 pb-2 pt-4">
        {view ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('git.backToMenu')} disabled={Boolean(state.pending)} onPress={() => { setView(null); panel.resetAction(); }} icon={iconSource('chevron-back')} />
        ) : null}
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            {view ? null : <Icon name="logo-github" size={20} className="text-foreground" />}
            <Heading size="md" numberOfLines={1} className="shrink">{viewTitle ? t(viewTitle) : t('git.operations')}</Heading>
          </View>
          {view ? null : <Text size="sm" numberOfLines={1}>{workspaceName || t('git.noWorkspace')}</Text>}
          <Text size="xs" numberOfLines={1} ellipsizeMode="middle" className="text-muted">{view ? state.repoPath : workspacePath}</Text>
        </View>
        {view ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('git.refreshStatus')} disabled={Boolean(state.pending)} onPress={() => { void panel.refresh(PR_VIEW_ACTIONS.has(view) ? 'pullRequest' : 'workspace'); }} icon={iconSource('refresh')} />
        ) : null}
        <Button size="icon" variant="ghost" accessibilityLabel={t('git.closeOperations')} onPress={onClose} icon={iconSource('close')} />
      </View>

      {!view && state.repoOptions.length > 1 ? (
        <View className="px-4 pb-2">
          <Pressable
            onPress={() => setChoosingRepo((open) => !open)}
            accessibilityRole="button"
            accessibilityLabel={t('git.selectRepository')}
            accessibilityState={{ expanded: choosingRepo }}
            className="flex-row items-center gap-2 rounded-lg border border-border px-3 py-2 active:bg-surface"
          >
            <Icon name="git-network-outline" size={16} className="text-muted" />
            <Text size="sm" numberOfLines={1} className="flex-1">
              {selectedRepo ? `${selectedRepo.name}${selectedRepo.uninitialized ? ` · ${t('git.repoUninitialized')}` : selectedRepo.containing ? ` · ${t('git.containingRepo')}` : ''}` : state.repoPath}
            </Text>
            <Icon name={choosingRepo ? 'chevron-up' : 'chevron-down'} size={16} className="text-muted" />
          </Pressable>
          {choosingRepo ? (
            <View className="mt-1 overflow-hidden rounded-lg border border-border">
              {state.repoOptions.map((repo) => (
                <Pressable
                  key={repo.path}
                  onPress={() => { setChoosingRepo(false); void panel.selectRepo(repo.path); }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: repo.path === state.repoPath }}
                  className={`gap-0.5 px-3 py-2 active:bg-surface ${repo.path === state.repoPath ? 'bg-surface' : ''}`}
                >
                  <Text size="sm" numberOfLines={1}>{repo.name}{repo.uninitialized ? ` · ${t('git.repoUninitialized')}` : repo.containing ? ` · ${t('git.containingRepo')}` : ''}</Text>
                  <Text size="xs" numberOfLines={1} className="text-muted">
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
            onHandToAgent={(id) => sendToAgent(id, id === state.failure?.id)}
            onOpenWorktree={openWorktree}
            openingWorktree={openingWorktree}
          />
          {sendError ? <View className="pt-3"><Notice status="danger" description={sendError} /></View> : null}
        </ScrollView>
      ) : (
        <>
          <View className="px-4 pb-2">
            <Tabs value={tab} onValueChange={(next) => setTab(SHEET_TABS.find((item) => item === next) ?? 'status')} variant="segment" icons="selected">
              <TabsList>
                <TabsTrigger value="status" icon={iconSource('pulse-outline')}>
                  {changedFiles ? `${t('git.tabStatus')} ${changedFiles}` : t('git.tabStatus')}
                </TabsTrigger>
                <TabsTrigger value="pull-requests" icon={iconSource('git-pull-request-outline')}>
                  {prCount ? `${t('git.tabPullRequests')} ${prCount}` : t('git.tabPullRequests')}
                </TabsTrigger>
                <TabsTrigger value="issues" icon={iconSource('issue-outline')}>
                  {issueCount ? `${t('git.tabIssues')} ${issueCount}` : t('git.tabIssues')}
                </TabsTrigger>
                <TabsTrigger value="runs" icon={iconSource('play-circle-outline')}>{t('git.tabCi')}</TabsTrigger>
                <TabsTrigger value="operations" icon={iconSource('flash-outline')}>
                  {t('git.tabOperations')}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </View>
          {(tab === 'issues' || tab === 'runs') && sendError ? <View className="px-4 pb-2"><Notice status="danger" description={sendError} /></View> : null}
          {(tab === 'issues' || tab === 'runs') && running ? <View className="px-4 pb-2"><Notice description={t('git.writingBlocked')} /></View> : null}
          {tab === 'status' || (tab !== 'operations' && state.status.data?.initialized === false) ? (
            // Outside a repository the list tabs show the overview's "not a repository" too.
            <ScrollView className="flex-1" contentContainerClassName="px-4 pb-8">
              <GitOverview panel={panel} state={state} onJump={jump} ci={ci} onOpenTab={setTab} />
            </ScrollView>
          ) : tab === 'pull-requests' ? (
            <GitPullRequestsPanel list={lists.pullRequests} state={prState} onStateChange={setPrState} currentNumber={state.pullRequest.data?.pullRequest?.number} />
          ) : tab === 'issues' ? (
            <GitIssuesPanel list={lists.issues} state={issueState} onStateChange={setIssueState} onAgent={handIssue} agentDisabled={agentBlocked} sendingKey={sending} />
          ) : tab === 'runs' ? (
            <GitRunsPanel list={lists.runs} scope={runScope} onScopeChange={setRunScope} branch={branch} onAgent={fixRun} agentDisabled={agentBlocked} sendingKey={sending} />
          ) : (
            <View className="flex-1">
              <View className="gap-2 px-4 pb-2">
                <View className="flex-row items-center gap-2">
                  <ProviderIcon provider={provider} color={foreground} size={16} />
                  <Text size="xs" numberOfLines={1} className="flex-1 text-muted">{t('git.sendTo', { provider: link.providers.find((item) => item.id === provider)?.displayName || provider, title: conversationTitle })}</Text>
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
              <ScrollView ref={list} className="flex-1" contentContainerClassName="px-2 pb-8" keyboardShouldPersistTaps="handled">
                {groups.length ? groups.map((group) => (
                  <View key={group.id} className="pb-2" onLayout={(event) => groupOffsets.current.set(group.id, event.nativeEvent.layout.y)}>
                    <Text size="xs" className="px-2 pb-1 pt-2 font-semibold text-muted">{t(group.title)}</Text>
                    {group.actions.map((action) => {
                      const disabled = unavailable || Boolean(sending) || (action.mode === 'agent' && running) || (writingBlocked && (action.id === 'init' || action.id === 'push'));
                      return (
                        <Pressable
                          key={action.id}
                          onPress={() => choose(action.id)}
                          disabled={disabled}
                          accessibilityRole="button"
                          accessibilityState={{ disabled }}
                          className={`min-h-14 flex-row items-center gap-3 rounded-lg px-2 py-2 active:bg-surface ${disabled ? 'opacity-40' : ''}`}
                        >
                          <Icon
                            name={group.id.startsWith('pr') || group.id === 'pull-requests' ? 'git-pull-request-outline' : action.id === 'push' || action.id === 'commit-and-push' ? 'cloud-upload-outline' : group.id === 'worktrees' ? 'layers-outline' : group.id === 'branches' ? 'git-branch-outline' : 'git-commit-outline'}
                            size={18}
                            className="text-muted"
                          />
                          <View className="min-w-0 flex-1 gap-0.5">
                            <Text size="sm" className="font-medium">{t(action.title)}</Text>
                            <Text size="xs" className="text-muted">{t(action.description)} · {action.mode === 'agent' ? 'Agent' : t('git.modeDirect')}</Text>
                          </View>
                          {sending === action.id ? <Spinner size="small" /> : <Icon name="chevron-forward" size={16} className="text-muted" />}
                        </Pressable>
                      );
                    })}
                  </View>
                )) : <Text size="sm" className="py-8 text-center text-muted">{t('git.noMatch')}</Text>}
              </ScrollView>
            </View>
          )}
        </>
      )}
    </SafeAreaView>
  );
}
