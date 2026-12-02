import { memo, type ComponentProps, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { useT, type MessageKey } from '../../i18n';
import {
  externalHttpUrl, pinCurrentPullRequest, runDuration, runFailed,
  type GitHubIssueItem, type GitHubListKind, type GitHubListState, type GitHubPullRequestItem, type GitHubRunItem,
} from '../../session/git';
import type { GitHubList, GitHubListView } from '../../session/gitHubLists';
import { useStore } from '../../session/store';
import { relativeTime } from '../format';
import { Icon, iconSource } from '../icon';
import { Spinner } from '../spinner';
import { Tag, type TagTone } from '../tag';
import { Text } from '../text';
import { openPullRequest } from './git-overview';

// The Git sheet's PR, issue and CI tabs, after the desktop's `GitHubListPanels`:
// a filter, the list with paging, and a row that opens the item in the browser.

type IconName = ComponentProps<typeof Icon>['name'];
type Visual = { icon: IconName; className: string; label: MessageKey };

function when(at: string): string {
  const time = Date.parse(at);
  return Number.isFinite(time) ? relativeTime(time) : '';
}

/** One row: the whole row opens the item; `action` sits beside it. */
function Row({ visual, title, url, number, meta, tags, action }: {
  visual: Visual; title: string; url: string; number?: number; meta: string; tags?: ReactNode; action?: ReactNode;
}) {
  const t = useT();
  const href = externalHttpUrl(url);
  return (
    <View className="flex-row items-center gap-2">
      <Pressable
        onPress={() => openPullRequest(href)}
        disabled={!href}
        accessibilityRole="link"
        accessibilityLabel={`${t(visual.label)}, ${title}${number !== undefined ? ` #${number}` : ''}`}
        accessibilityHint={href ? t('git.openInBrowser') : undefined}
        className="min-w-0 flex-1 flex-row items-start gap-3 rounded-xl px-2 py-2.5 active:bg-surface"
      >
        <Icon name={visual.icon} size={16} className={`mt-0.5 ${visual.className}`} />
        <View className="min-w-0 flex-1 gap-1">
          <View className="flex-row items-baseline gap-1.5">
            <Text size="sm" numberOfLines={2} className="shrink font-medium">{title}</Text>
            {number !== undefined ? <Text size="xs" className="font-mono text-muted">#{number}</Text> : null}
          </View>
          {meta ? <Text size="xs" numberOfLines={1} className="text-muted">{meta}</Text> : null}
          {tags ? <View className="flex-row flex-wrap gap-1.5">{tags}</View> : null}
        </View>
      </Pressable>
      {action ? <View className="pr-1">{action}</View> : null}
    </View>
  );
}

function prVisual(pr: GitHubPullRequestItem): Visual {
  if (pr.state === 'merged') return { icon: 'git-merge-outline', className: 'text-syntax-keyword', label: 'git.prStateMerged' };
  if (pr.state === 'closed') return { icon: 'git-pull-request-outline', className: 'text-destructive', label: 'git.prStateClosed' };
  if (pr.draft) return { icon: 'git-pull-request-outline', className: 'text-muted', label: 'git.draft' };
  return { icon: 'git-pull-request-outline', className: 'text-success', label: 'git.prStateOpen' };
}

const PullRequestRow = memo(function PullRequestRow({ pr, current }: { pr: GitHubPullRequestItem; current: boolean }) {
  const t = useT();
  const checks: [TagTone, MessageKey] | null = pr.checks === 'success' ? ['success', 'git.checksSuccess']
    : pr.checks === 'failure' || pr.checks === 'error' ? ['danger', 'git.checksFailure']
      : pr.checks === 'pending' || pr.checks === 'expected' ? ['warning', 'git.checksRunning'] : null;
  const review: [TagTone, MessageKey] | null = pr.reviewDecision === 'approved' ? ['success', 'git.reviewApproved']
    : pr.reviewDecision === 'changes_requested' ? ['danger', 'git.reviewChangesRequested']
      : pr.reviewDecision === 'review_required' && pr.state === 'open' ? ['default', 'git.reviewRequired'] : null;
  const meta = [pr.author, when(pr.updatedAt), `${pr.headRef} → ${pr.baseRef}`].filter(Boolean).join(' · ');
  const tags = [
    current ? <Tag key="current" tone="accent">{t('git.currentBranch')}</Tag> : null,
    pr.draft && pr.state === 'open' ? <Tag key="draft">{t('git.draft')}</Tag> : null,
    review ? <Tag key="review" tone={review[0]}>{t(review[1])}</Tag> : null,
    checks ? <Tag key="checks" tone={checks[0]}>{t(checks[1])}</Tag> : null,
    pr.comments ? <Tag key="comments">{t('git.commentCount', { count: pr.comments })}</Tag> : null,
    ...pr.labels.map((label) => <Tag key={`label:${label.name}`}>{label.name}</Tag>),
  ].filter(Boolean);
  return <Row visual={prVisual(pr)} title={pr.title} url={pr.url} number={pr.number} meta={meta} tags={tags.length ? tags : undefined} />;
});

function issueVisual(issue: GitHubIssueItem): Visual {
  if (issue.state === 'open') return { icon: 'issue-outline', className: 'text-success', label: 'git.issueStateOpen' };
  if (issue.stateReason === 'not_planned' || issue.stateReason === 'duplicate') return { icon: 'stop-circle-outline', className: 'text-muted', label: 'git.issueStateNotPlanned' };
  return { icon: 'checkmark-circle-outline', className: 'text-syntax-keyword', label: 'git.issueStateCompleted' };
}

const IssueRow = memo(function IssueRow({ issue, onAgent, agentDisabled, sending }: {
  issue: GitHubIssueItem; onAgent?: (issue: GitHubIssueItem) => void; agentDisabled: boolean; sending: boolean;
}) {
  const t = useT();
  const meta = [issue.author, when(issue.updatedAt), issue.comments ? t('git.commentCount', { count: issue.comments }) : ''].filter(Boolean).join(' · ');
  return (
    <Row
      visual={issueVisual(issue)}
      title={issue.title}
      url={issue.url}
      number={issue.number}
      meta={meta}
      tags={issue.labels.length ? issue.labels.map((label) => <Tag key={label.name}>{label.name}</Tag>) : undefined}
      action={issue.state === 'open' && onAgent ? (
        <Button size="sm" variant="secondary" disabled={agentDisabled} loading={sending} onPress={() => onAgent(issue)}>{t('git.handIssueToAgent')}</Button>
      ) : undefined}
    />
  );
});

function runVisual(run: GitHubRunItem): Visual {
  if (run.status !== 'completed') {
    return run.status === 'in_progress'
      ? { icon: 'refresh', className: 'text-warning', label: 'git.runInProgress' }
      : { icon: 'time-outline', className: 'text-warning', label: 'git.runQueued' };
  }
  switch (run.conclusion) {
    case 'success': return { icon: 'checkmark-circle-outline', className: 'text-success', label: 'git.runSuccess' };
    case 'cancelled': return { icon: 'stop-circle-outline', className: 'text-muted', label: 'git.runCancelled' };
    case 'skipped': case 'neutral': case 'stale': return { icon: 'stop-circle-outline', className: 'text-muted', label: 'git.runSkipped' };
    case 'action_required': return { icon: 'alert-circle-outline', className: 'text-warning', label: 'git.runActionRequired' };
    case 'timed_out': return { icon: 'close-circle', className: 'text-destructive', label: 'git.runTimedOut' };
    default: return { icon: 'close-circle', className: 'text-destructive', label: 'git.runFailure' };
  }
}

const RunRow = memo(function RunRow({ run, onAgent, agentDisabled, sending }: {
  run: GitHubRunItem; onAgent?: (run: GitHubRunItem) => void; agentDisabled: boolean; sending: boolean;
}) {
  const t = useT();
  const meta = [`${run.workflow} #${run.runNumber}`, run.event, run.branch, run.headSha.slice(0, 7),
    run.status === 'completed' ? runDuration(run.startedAt, run.updatedAt) : '', when(run.createdAt)].filter(Boolean).join(' · ');
  return (
    <Row
      visual={runVisual(run)}
      title={run.title || run.workflow}
      url={run.url}
      meta={meta}
      action={runFailed(run) && onAgent ? (
        <Button size="sm" variant="secondary" disabled={agentDisabled} loading={sending} onPress={() => onAgent(run)}>{t('git.fixRunWithAgent')}</Button>
      ) : undefined}
    />
  );
});

const EMPTY_KEYS: Record<GitHubListKind, MessageKey> = { 'pull-requests': 'git.emptyPrs', issues: 'git.emptyIssues', runs: 'git.emptyRuns' };
const EMPTY_ICONS: Record<GitHubListKind, IconName> = { 'pull-requests': 'git-pull-request-outline', issues: 'issue-outline', runs: 'play-circle-outline' };

function Empty({ icon, title, description, children }: { icon: IconName; title: string; description?: string; children?: ReactNode }) {
  return (
    <View className="items-center gap-2 px-6 py-12">
      <Icon name={icon} size={28} className="text-muted" />
      <Text className="text-center font-semibold">{title}</Text>
      {description ? <Text size="sm" className="text-center text-muted" selectable>{description}</Text> : null}
      {children}
    </View>
  );
}

/** Filter bar, states and paging around one list. */
function ListShell<K extends GitHubListKind>({ kind, list, view, filter, emptyTitle, children }: {
  kind: K; list: GitHubList<K>; view: GitHubListView<K>; filter: ReactNode; emptyTitle?: string; children: ReactNode;
}) {
  const t = useT();
  const repository = view.repository.replace(/^github\.com\//, '');
  let body: ReactNode;
  if (view.unsupported) {
    body = <Empty icon="alert-circle-outline" title={t('git.listUnsupportedTitle')} description={t('git.listUnsupportedHint')} />;
  } else if (view.initialized === false) {
    body = <Empty icon={EMPTY_ICONS[kind]} title={t('git.notRepoTitle')} description={t('git.notRepoHint')} />;
  } else if (view.error && !view.items.length) {
    body = (
      <Empty icon="alert-circle-outline" title={t('git.listErrorTitle')} description={view.error}>
        <Button size="sm" variant="secondary" startIcon={iconSource('refresh')} onPress={() => list.refresh()}>{t('git.retry')}</Button>
      </Empty>
    );
  } else if ((view.loading || view.initialized === null) && !view.items.length) {
    // Also before the first read starts (the overview is still reading the repository).
    body = <View className="min-h-40 items-center justify-center py-8"><Spinner /></View>;
  } else if (!view.items.length) {
    body = <Empty icon={EMPTY_ICONS[kind]} title={emptyTitle ?? t(EMPTY_KEYS[kind])} />;
  } else {
    body = (
      <View className="gap-0.5" accessibilityState={{ busy: view.loading }}>
        {children}
        {view.error ? <Text size="xs" className="px-2 pt-2 text-warning" selectable>{t('git.sectionReadFailed', { error: view.error })}</Text> : null}
        {view.cursor ? (
          <View className="items-center pt-2">
            <Button size="sm" variant="secondary" loading={view.loadingMore} disabled={view.loadingMore} onPress={() => { void list.loadMore(); }}>{t('git.loadMore')}</Button>
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View className="flex-1">
      <View className="flex-row items-center gap-2 px-4 pb-2">
        {filter}
        <Text size="xs" numberOfLines={1} className="min-w-0 flex-1 text-right text-muted">{repository}</Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('git.refreshList')} disabled={view.loading || view.unsupported} onPress={() => list.refresh()} icon={iconSource('refresh')} />
      </View>
      <ScrollView className="flex-1" contentContainerClassName="px-2 pb-8">{body}</ScrollView>
    </View>
  );
}

const STATES: readonly GitHubListState[] = ['open', 'closed', 'all'];
const STATE_KEYS: Record<GitHubListState, MessageKey> = { open: 'git.filterOpen', closed: 'git.filterClosed', all: 'git.filterAll' };

function StateFilter({ value, onChange }: { value: GitHubListState; onChange: (state: GitHubListState) => void }) {
  const t = useT();
  return (
    <Tabs value={value} onValueChange={(next) => { const found = STATES.find((item) => item === next); if (found) onChange(found); }} variant="segment" accessibilityLabel={t('git.listFilter')}>
      <TabsList>
        {STATES.map((item) => <TabsTrigger key={item} value={item}>{t(STATE_KEYS[item])}</TabsTrigger>)}
      </TabsList>
    </Tabs>
  );
}

export function GitPullRequestsPanel({ list, state, onStateChange, currentNumber }: {
  list: GitHubList<'pull-requests'>; state: GitHubListState; onStateChange: (state: GitHubListState) => void;
  /** The current branch's PR, pinned first. */
  currentNumber?: number;
}) {
  const view = useStore(list.state);
  return (
    <ListShell kind="pull-requests" list={list} view={view} filter={<StateFilter value={state} onChange={onStateChange} />}>
      {pinCurrentPullRequest(view.items, currentNumber).map((pr) => <PullRequestRow key={pr.number} pr={pr} current={pr.number === currentNumber} />)}
    </ListShell>
  );
}

export function GitIssuesPanel({ list, state, onStateChange, onAgent, agentDisabled, sendingKey }: {
  list: GitHubList<'issues'>; state: GitHubListState; onStateChange: (state: GitHubListState) => void;
  onAgent: (issue: GitHubIssueItem) => void; agentDisabled: boolean; sendingKey: string | null;
}) {
  const view = useStore(list.state);
  return (
    <ListShell kind="issues" list={list} view={view} filter={<StateFilter value={state} onChange={onStateChange} />}>
      {view.items.map((issue) => <IssueRow key={issue.number} issue={issue} onAgent={onAgent} agentDisabled={agentDisabled} sending={sendingKey === issueSendKey(issue)} />)}
    </ListShell>
  );
}

export function GitRunsPanel({ list, scope, onScopeChange, branch, onAgent, agentDisabled, sendingKey }: {
  list: GitHubList<'runs'>; scope: 'branch' | 'all'; onScopeChange: (scope: 'branch' | 'all') => void;
  /** The current branch; without one only "all branches" is offered. */
  branch: string;
  onAgent: (run: GitHubRunItem) => void; agentDisabled: boolean; sendingKey: string | null;
}) {
  const t = useT();
  const view = useStore(list.state);
  const filter = (
    <Tabs value={branch ? scope : 'all'} onValueChange={(next) => onScopeChange(next === 'branch' ? 'branch' : 'all')} variant="segment" accessibilityLabel={t('git.listFilter')}>
      <TabsList>
        <TabsTrigger value="branch" disabled={!branch}>{t('git.ciThisBranch')}</TabsTrigger>
        <TabsTrigger value="all">{t('git.ciAllBranches')}</TabsTrigger>
      </TabsList>
    </Tabs>
  );
  return (
    <ListShell kind="runs" list={list} view={view} filter={filter} emptyTitle={branch && scope === 'branch' ? t('git.emptyRunsBranch', { branch }) : undefined}>
      {view.items.map((run) => <RunRow key={run.id} run={run} onAgent={onAgent} agentDisabled={agentDisabled} sending={sendingKey === runSendKey(run)} />)}
    </ListShell>
  );
}

/** The sending keys of the rows' agent buttons (the desktop's `issue-<n>` / `run-<id>`). */
export const issueSendKey = (issue: GitHubIssueItem) => `issue-${issue.number}`;
export const runSendKey = (run: GitHubRunItem) => `run-${run.id}`;
