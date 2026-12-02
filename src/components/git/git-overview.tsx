import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import {
  externalHttpUrl, gitFileBadge, nextCommitReveal, shouldPrefetchCommits, GIT_LOG_PAGE_SIZE,
  type GitLogCommit, type GitPullRequest, type GitRepositoryFile, type GitStatusSummary,
} from '../../session/git';
import type { GitActionGroupId } from '../../session/gitActions';
import type { GitPanel, GitPanelState } from '../../session/gitPanel';
import { relativeTime } from '../format';
import { Icon } from '../icon';
import { useNotify } from '../notify';
import { Tag, type TagTone } from '../tag';
import { Spinner } from '../spinner';
import { Text } from '../text';

// The Git menu's read-only first tab, after the desktop's `GitStatusOverview`.

type IconName = ComponentProps<typeof Icon>['name'];

const VISIBLE_FILES = 5;

const FILE_LABELS: Record<ReturnType<typeof gitFileBadge>['kind'], { key: MessageKey; tone: TagTone }> = {
  untracked: { key: 'git.fileUntracked', tone: 'success' },
  conflicted: { key: 'git.fileConflicted', tone: 'danger' },
  deleted: { key: 'git.fileDeleted', tone: 'danger' },
  added: { key: 'git.fileAdded', tone: 'success' },
  renamed: { key: 'git.fileRenamed', tone: 'accent' },
  modified: { key: 'git.fileModified', tone: 'warning' },
};

export const PR_MERGE_STATE_KEYS: Record<string, MessageKey> = {
  clean: 'git.mergeStateClean', dirty: 'git.mergeStateDirty', blocked: 'git.mergeStateBlocked',
  behind: 'git.mergeStateBehind', unstable: 'git.mergeStateUnstable', unknown: 'git.mergeStateUnknown',
};

export function openPullRequest(url: string | undefined) {
  const href = externalHttpUrl(url);
  if (href) void WebBrowser.openBrowserAsync(href);
}

function Section({ icon, title, action, first = false, children }: { icon: IconName; title: string; action?: ReactNode; first?: boolean; children: ReactNode }) {
  return (
    <View className={`gap-2 py-3 ${first ? '' : 'border-t border-border'}`}>
      <View className="min-h-8 flex-row items-center justify-between gap-2">
        <View className="flex-row items-center gap-1.5">
          <Icon name={icon} size={14} className="text-muted" />
          <Text size="xs" className="font-semibold text-muted">{title}</Text>
        </View>
        {action}
      </View>
      {children}
    </View>
  );
}

function JumpButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" hitSlop={6} className="flex-row items-center gap-0.5 rounded-md px-2 py-1 active:bg-surface">
      <Text size="xs" className="font-medium text-muted">{label}</Text>
      <Icon name="chevron-forward" size={14} className="text-muted" />
    </Pressable>
  );
}

function SectionError({ error }: { error: string }) {
  const t = useT();
  return <Text size="xs" className="text-warning" selectable>{t('git.sectionReadFailed', { error })}</Text>;
}

function Changes({ status, files, filesTruncated }: { status: GitStatusSummary; files: readonly GitRepositoryFile[]; filesTruncated: boolean }) {
  const t = useT();
  if (status.changedFiles === 0) {
    return (
      <View className="flex-row flex-wrap items-baseline gap-2">
        <Text className="font-semibold">{t('git.cleanTree')}</Text>
        <Text size="xs" className="text-muted">{t('git.cleanTreeHint')}</Text>
      </View>
    );
  }
  const total = status.additions + status.deletions;
  const hidden = Math.max(0, files.length - VISIBLE_FILES);
  const more = status.statsTruncated ? '…' : '';
  return (
    <View className="gap-2">
      <View className="flex-row flex-wrap items-baseline gap-x-2.5">
        <Text className="font-semibold">{t('git.changesHeadline', { count: status.changedFiles })}</Text>
        <Text size="xs" className="font-semibold tabular-nums text-success">+{status.additions}{more}</Text>
        <Text size="xs" className="font-semibold tabular-nums text-destructive">−{status.deletions}{more}</Text>
      </View>
      {total > 0 ? (
        <View className="h-1 flex-row overflow-hidden rounded-full bg-surface">
          <View className="bg-success" style={{ flex: status.additions }} />
          <View className="bg-destructive" style={{ flex: status.deletions }} />
        </View>
      ) : null}
      {files.slice(0, VISIBLE_FILES).map((file) => {
        const badge = gitFileBadge(file.status);
        const label = FILE_LABELS[badge.kind];
        const slash = file.path.lastIndexOf('/');
        return (
          <View key={file.path} className="flex-row items-center gap-2" accessible accessibilityLabel={`${t(label.key)} ${file.path}`}>
            <Tag tone={label.tone} className="w-6 px-0 font-mono">{badge.code}</Tag>
            {/* Head-truncated so the file name stays visible under a long directory. */}
            <Text size="xs" numberOfLines={1} ellipsizeMode="head" className="min-w-0 flex-1 font-mono">
              {slash >= 0 ? file.path.slice(0, slash + 1) : ''}<Text size="xs" className="font-mono font-semibold">{file.path.slice(slash + 1)}</Text>
            </Text>
            {file.additions ? <Text size="xs" className="font-mono text-success">+{file.additions}</Text> : null}
            {file.deletions ? <Text size="xs" className="font-mono text-destructive">−{file.deletions}</Text> : null}
          </View>
        );
      })}
      {hidden > 0 || filesTruncated ? (
        <Text size="xs" className="text-muted">{t('git.moreFiles', { count: hidden })}{filesTruncated ? t('git.partialStats') : ''}</Text>
      ) : null}
    </View>
  );
}

function RemoteTags({ status }: { status: GitStatusSummary }) {
  const t = useT();
  // Older backends omit these fields entirely; say nothing rather than guess.
  if (status.ahead === undefined) return null;
  const tags: ReactNode[] = [];
  if (status.upstream) {
    if (status.ahead) tags.push(<Tag key="ahead" tone="warning">{`↑ ${t('git.aheadOfUpstream', { count: status.ahead })}`}</Tag>);
    if (status.behind) tags.push(<Tag key="behind" tone="accent">{`↓ ${t('git.behindUpstream', { count: status.behind })}`}</Tag>);
    if (!status.ahead && !status.behind) tags.push(<Tag key="synced" tone="success">{t('git.syncedWith', { upstream: status.upstream })}</Tag>);
  } else if (status.ahead !== null) {
    tags.push(<Tag key="none">{t('git.noUpstream')}</Tag>);
    if (status.ahead > 0) tags.push(<Tag key="unpushed" tone="warning">{`↑ ${t('git.notOnRemote', { count: status.ahead })}`}</Tag>);
  } else if (status.branch !== null) {
    tags.push(<Tag key="noremote">{t('git.noRemote')}</Tag>);
  }
  if (!tags.length) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-1.5">
      <Text size="xs" className="text-muted">{t('git.remoteLabel')}</Text>
      {tags}
    </View>
  );
}

function CommitRow({ commit, head }: { commit: GitLogCommit; head: boolean }) {
  const t = useT();
  const notify = useNotify();
  const unpushed = commit.pushed === false;
  // The desktop commit trail's copy button; here a long press, as rows have no hover.
  const copyHash = () => {
    void Clipboard.setStringAsync(commit.sha).then(() => notify({ status: 'success', title: t('common.copied') }));
  };
  return (
    <Pressable onLongPress={copyHash} accessibilityRole="button" accessibilityHint={t('git.copyHash')} accessibilityActions={[{ name: 'copy', label: t('git.copyHash') }]} onAccessibilityAction={copyHash} className="flex-row items-start gap-2.5 py-1">
      <View className={`mt-1 size-3 rounded-full border-2 ${unpushed ? 'border-warning bg-warning/20' : 'border-muted bg-background'}`} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text size="sm" numberOfLines={2} selectable>{commit.subject}</Text>
        <View className="flex-row flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <Text size="xs" className="font-mono text-syntax-keyword" selectable>{commit.sha.slice(0, 7)}</Text>
          <Text size="xs" numberOfLines={1} className="shrink text-muted">{commit.authorName} · {relativeTime(commit.authoredAt * 1000)}</Text>
          {unpushed ? <Tag tone="warning">{t('git.unpushed')}</Tag> : null}
          {head ? <Tag>HEAD</Tag> : null}
        </View>
      </View>
    </Pressable>
  );
}

function CommitHistory({ commits, onMore }: { commits: GitPanelState['commits']; onMore: () => Promise<void> }) {
  const t = useT();
  // The latest commit by default; each expand reveals up to a page more, with one page loaded ahead.
  const [shown, setShown] = useState(1);
  const visibleCount = Math.min(shown, commits.items.length);
  const reveal = nextCommitReveal(commits.items.length, visibleCount, commits.hasMore);
  const prefetch = !commits.loading && !commits.error && shouldPrefetchCommits(commits.items.length, visibleCount, commits.hasMore);
  useEffect(() => {
    if (prefetch) void onMore();
  }, [prefetch, onMore]);
  if (!commits.items.length) {
    if (commits.unsupported) return <Text size="xs" className="text-muted">{t('git.commitsUnsupported')}</Text>;
    if (commits.loading) return <Spinner size="small" className="self-start" />;
    if (commits.error) return <SectionError error={commits.error} />;
    return <Text size="xs" className="text-muted">{t('git.noCommits')}</Text>;
  }
  const more = async () => {
    if (!reveal) return;
    if (reveal.count === undefined) await onMore();
    setShown(visibleCount + (reveal.count ?? GIT_LOG_PAGE_SIZE));
  };
  const loadingMore = commits.loading && reveal?.count === undefined;
  return (
    <View>
      {commits.items.slice(0, visibleCount).map((commit, index) => <CommitRow key={commit.sha} commit={commit} head={index === 0} />)}
      {commits.error ? <SectionError error={commits.error} /> : null}
      {reveal || visibleCount > 1 ? (
        <View className="flex-row gap-1 pt-1">
          {reveal ? (
            <Pressable onPress={() => { void more(); }} disabled={loadingMore} accessibilityRole="button" className="flex-row items-center gap-1 rounded-md px-2 py-1 active:bg-surface">
              {loadingMore ? <Spinner size="small" /> : <Icon name="chevron-down" size={14} className="text-foreground" />}
              <Text size="xs" className="font-medium">{reveal.count === undefined ? t('git.showEarlierCommitsUncounted') : t('git.showEarlierCommits', { count: reveal.count })}</Text>
            </Pressable>
          ) : null}
          {visibleCount > 1 ? (
            <Pressable onPress={() => setShown(1)} accessibilityRole="button" className="flex-row items-center gap-1 rounded-md px-2 py-1 active:bg-surface">
              <Icon name="chevron-up" size={14} className="text-muted" />
              <Text size="xs" className="font-medium text-muted">{t('git.collapse')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export function prStateLabel(pr: GitPullRequest, t: ReturnType<typeof useT>): string {
  if (pr.draft) return t('git.draft');
  return pr.state === 'merged' ? t('git.prStateMerged') : pr.state === 'closed' ? t('git.prStateClosed') : t('git.prStateOpen');
}

export function PullRequestCard({ pr }: { pr: GitPullRequest }) {
  const t = useT();
  const url = externalHttpUrl(pr.url);
  const merge = pr.mergeable === 'mergeable' ? <Tag tone="success">{t('git.mergeable')}</Tag>
    : pr.mergeable === 'unknown' ? <Tag>{t('git.mergeStateUnknown')}</Tag>
      : <Tag tone="danger">{t('git.unmergeable', { detail: PR_MERGE_STATE_KEYS[pr.mergeState] ? ` · ${t(PR_MERGE_STATE_KEYS[pr.mergeState])}` : '' })}</Tag>;
  const checks = [
    t('git.checksPassing', { count: pr.checks.passing }),
    pr.checks.failing ? t('git.checksFailing', { count: pr.checks.failing }) : '',
    pr.checks.pending ? t('git.checksPending', { count: pr.checks.pending }) : '',
  ].filter(Boolean).join(' · ');
  return (
    <Pressable
      onPress={() => openPullRequest(pr.url)}
      disabled={!url}
      accessibilityRole="link"
      accessibilityLabel={t('git.openPrInBrowser', { number: pr.number, title: pr.title })}
      className="gap-1.5 rounded-xl bg-surface p-3 active:opacity-70"
    >
      <View className="flex-row items-center gap-1.5">
        <Icon name="git-pull-request-outline" size={16} className={pr.state === 'closed' ? 'text-destructive' : pr.state === 'merged' ? 'text-syntax-keyword' : 'text-success'} />
        <Text size="sm" className="font-mono font-medium">#{pr.number}</Text>
        <Text size="sm" numberOfLines={1} className="min-w-0 flex-1 font-medium">{pr.title}</Text>
        {url ? <Icon name="open-outline" size={14} className="text-muted" /> : null}
      </View>
      <Text size="xs" numberOfLines={1} className="font-mono text-muted">{pr.headRef} → {pr.baseRef}</Text>
      <View className="flex-row flex-wrap gap-1.5">
        <Tag tone="accent">{prStateLabel(pr, t)}</Tag>
        {merge}
        <Tag tone={pr.checks.failing ? 'danger' : pr.checks.pending ? 'warning' : 'success'}>{checks}</Tag>
        <Tag>{t('git.reviewsSummary', { approved: pr.reviews.approved, changes: pr.reviews.changesRequested, comments: pr.reviews.commented })}</Tag>
      </View>
    </Pressable>
  );
}

/** The latest commit's Actions runs as one chip that opens the CI tab (the desktop's `CiLine`). */
function CiLine({ ci, onOpen }: { ci: { failing: number; running: number }; onOpen?: () => void }) {
  const t = useT();
  const [tone, label]: [TagTone, string] = ci.failing
    ? ['danger', t('git.ciFailing', { count: ci.failing })]
    : ci.running ? ['warning', t('git.ciRunning', { count: ci.running })]
      : ['success', t('git.ciPassing')];
  return (
    <View className="flex-row items-center gap-3">
      <Text size="xs" className="text-muted">{t('git.ciLabel')}</Text>
      <Pressable onPress={onOpen} disabled={!onOpen} accessibilityRole="button" accessibilityLabel={`${t('git.ciOpenTab')}: ${label}`} hitSlop={6} className="flex-row items-center gap-1 active:opacity-70">
        <Tag tone={tone}>{label}</Tag>
        {onOpen ? <Icon name="chevron-forward" size={12} className="text-muted" /> : null}
      </Pressable>
    </View>
  );
}

export function GitOverview({ panel, state, onJump, ci, onOpenTab }: {
  panel: GitPanel;
  state: GitPanelState;
  onJump: (group: GitActionGroupId) => void;
  /** The head commit's CI runs; null while unknown or without runs. */
  ci?: { failing: number; running: number } | null;
  onOpenTab?: (tab: 'pull-requests' | 'runs') => void;
}) {
  const t = useT();
  const loadMore = useCallback(() => panel.loadMoreCommits(), [panel]);
  const status = state.status.data;
  if (!status) {
    return (
      <View className="min-h-40 items-center justify-center py-8">
        {state.status.error ? <SectionError error={state.status.error} /> : <Spinner />}
      </View>
    );
  }
  if (!status.initialized) {
    return (
      <View className="items-center gap-2 px-6 py-12">
        <Icon name="folder-open-outline" size={32} className="text-muted" />
        <Text className="font-semibold">{t('git.notRepoTitle')}</Text>
        <Text size="sm" className="text-center text-muted">{t('git.notRepoHint')}</Text>
      </View>
    );
  }
  const snapshot = state.workspace.data;
  const prSnapshot = state.pullRequest.data;
  const pr = prSnapshot?.pullRequest ?? null;
  const worktrees = snapshot?.worktrees ?? [];
  return (
    <View>
      <Section first icon="create-outline" title={t('git.sectionChanges')} action={<JumpButton label={t('git.jumpCommitActions')} onPress={() => onJump('repository')} />}>
        <Changes status={status} files={state.files} filesTruncated={state.filesTruncated} />
      </Section>
      <Section icon="git-commit-outline" title={t('git.sectionCommits')} action={<JumpButton label={t('git.jumpPushActions')} onPress={() => onJump('repository')} />}>
        <RemoteTags status={status} />
        {ci ? <CiLine ci={ci} onOpen={onOpenTab ? () => onOpenTab('runs') : undefined} /> : null}
        <CommitHistory commits={state.commits} onMore={loadMore} />
      </Section>
      <Section icon="git-pull-request-outline" title={t('git.sectionPullRequest')} action={(
        <View className="flex-row items-center">
          {onOpenTab ? <JumpButton label={t('git.viewAllPrs')} onPress={() => onOpenTab('pull-requests')} /> : null}
          <JumpButton label={pr ? t('git.jumpPrActions') : t('git.createPrTitle')} onPress={() => onJump('pull-requests')} />
        </View>
      )}>
        {pr ? <PullRequestCard pr={pr} />
          : state.pullRequest.error ? <SectionError error={state.pullRequest.error} />
            : prSnapshot ? <Text size="xs" className="text-muted">{prSnapshot.branch ? t('git.noPrOnBranch', { branch: prSnapshot.branch }) : t('git.noPrDetached')}</Text>
              : <Spinner size="small" className="self-start" />}
      </Section>
      <Section icon="git-branch-outline" title={t('git.sectionBranches')} action={<JumpButton label={t('git.jumpBranchActions')} onPress={() => onJump('branches')} />}>
        <View className="flex-row flex-wrap items-center gap-x-2.5 gap-y-1">
          <Text className="font-mono font-semibold">{status.branch || t('git.noCommitDetached')}</Text>
          {status.worktreeKind ? <Tag tone={status.worktreeKind === 'linked' ? 'accent' : 'default'}>{status.worktreeKind === 'linked' ? t('git.linkedWorktree') : t('git.mainWorktree')}</Tag> : null}
          {snapshot ? (
            <Text size="xs" className="text-muted">
              {t('git.branchCounts', { local: snapshot.branches.filter((branch) => !branch.remote).length, remote: snapshot.branches.filter((branch) => branch.remote).length, worktrees: worktrees.length })}
            </Text>
          ) : null}
        </View>
        {state.workspace.error ? <SectionError error={state.workspace.error} />
          : !snapshot ? <Spinner size="small" className="self-start" />
            : worktrees.length > 1 ? worktrees.map((tree) => (
              <View key={tree.path} className={`flex-row items-start gap-2 rounded-lg px-2 py-1.5 ${tree.current ? 'bg-surface' : ''}`}>
                <Icon name="layers-outline" size={14} className="mt-0.5 text-muted" />
                <View className="min-w-0 flex-1 gap-0.5">
                  <View className="flex-row flex-wrap items-center gap-1">
                    <Text size="xs" numberOfLines={1} className="me-1 font-mono">{tree.branch || t('git.detachedHead')}</Text>
                    {tree.main ? <Tag>{t('git.mainWorktree')}</Tag> : null}
                    {tree.current ? <Tag tone="accent">{t('git.currentBranch')}</Tag> : null}
                    {tree.dirty ? <Tag tone="warning">{t('git.dirtyChanges')}</Tag> : null}
                    {tree.locked ? <Tag>{t('git.locked')}</Tag> : null}
                    {!tree.accessible ? <Tag tone="danger">{t('git.worktreeInaccessible')}</Tag> : null}
                  </View>
                  <Text size="xs" numberOfLines={1} ellipsizeMode="middle" className="font-mono text-muted">{tree.path}</Text>
                </View>
              </View>
            )) : null}
      </Section>
    </View>
  );
}
