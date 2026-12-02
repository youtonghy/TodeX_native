import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { externalHttpUrl, type GitPullRequestMethod, type GitWorkspaceOperation } from '../../session/git';
import { gitAction, PR_VIEW_ACTIONS, worktreeTarget, type GitActionId } from '../../session/gitActions';
import type { GitPanel, GitPanelState } from '../../session/gitPanel';
import { Field } from '../field';
import { Notice } from '../notice';
import { Checkbox } from '@todex/beui/beui/components/checkbox';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { openPullRequest, PR_MERGE_STATE_KEYS, prStateLabel } from './git-overview';
import { Button } from '@todex/beui/beui/components/button';
import { Spinner } from '../spinner';
import { Text } from '../text';
import { Input } from '@todex/beui/beui/components/input';
import { TextArea } from '../text-area';

// One direct action of the Git menu, after the desktop `GitActionsModal`'s
// action views. Confirmations are inline in the sheet.

const METHODS: readonly GitPullRequestMethod[] = ['merge', 'squash', 'rebase'];
const METHOD_KEYS = { merge: 'git.methodMerge', squash: 'git.methodSquash', rebase: 'git.methodRebase' } as const;
const isMethod = (value: string | undefined): value is GitPullRequestMethod => value === 'merge' || value === 'squash' || value === 'rebase';

const CARD = 'gap-2 rounded-xl bg-surface p-3';

function Line({ children }: { children: ReactNode }) {
  return <Text size="xs" className="text-muted" selectable>{children}</Text>;
}

export function GitActionView({ view, panel, state, writingBlocked, unavailable, onChoose, onHandToAgent, onOpenWorktree, openingWorktree }: {
  view: GitActionId;
  panel: GitPanel;
  state: GitPanelState;
  /** The conversation is running or sending: no writes. */
  writingBlocked: boolean;
  /** No connection or no agent to hand work to. */
  unavailable: boolean;
  onChoose: (id: GitActionId) => void;
  onHandToAgent: (id: GitActionId) => void;
  /** Opens a worktree as its own workspace; `created` after "create worktree" made it. */
  onOpenWorktree: (path: string, created: boolean) => void;
  /** The worktree path being opened. */
  openingWorktree: string | null;
}) {
  const t = useT();
  const [branchName, setBranchName] = useState('');
  const [startPoint, setStartPoint] = useState('');
  const [removePath, setRemovePath] = useState('');
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');
  const [prRepository, setPrRepository] = useState('');
  const [prBase, setPrBase] = useState('');
  const [prDraft, setPrDraft] = useState(false);
  const [confirming, setConfirming] = useState<GitActionId | null>(view !== 'view-pr' && PR_VIEW_ACTIONS.has(view) ? view : null);
  const [method, setMethod] = useState<GitPullRequestMethod>('merge');

  const busy = Boolean(state.pending);
  const locked = writingBlocked || busy || state.outcomeUnknown;
  const isPrView = PR_VIEW_ACTIONS.has(view);
  const snapshot = state.workspace.data;
  const prSnapshot = state.pullRequest.data;
  const pr = prSnapshot?.pullRequest ?? null;
  const viewState = isPrView ? prSnapshot : snapshot;
  const run = (id: GitActionId, operation: GitWorkspaceOperation) =>
    panel.run(id, operation, PR_VIEW_ACTIONS.has(id) ? 'pullRequest' : 'workspace', writingBlocked);

  const confirm = (id: GitActionId, label: string, operation: GitWorkspaceOperation, options: { danger?: boolean; hint: string; methodPicker?: boolean }) => (
    confirming === id ? (
      <View className={CARD}>
        <Text size="sm">{options.hint}</Text>
        {options.methodPicker ? (
          <View className="gap-1.5">
            <Text size="xs" className="text-muted">{t('git.mergeMethod')}</Text>
            <Tabs value={method} onValueChange={(next) => { if (isMethod(next)) setMethod(next); }} className="self-start" variant="segment">
              <TabsList>
                {METHODS.map((item) => <TabsTrigger key={item} value={item}>{t(METHOD_KEYS[item])}</TabsTrigger>)}
              </TabsList>
            </Tabs>
          </View>
        ) : null}
        <View className="flex-row gap-2">
          <Button size="sm" variant={options.danger ? 'destructive' : 'primary'} disabled={locked} onPress={() => { void run(id, operation).then((ok) => { if (ok) setConfirming(null); }); }}>{t('git.confirmLabel', { label })}</Button>
          <Button size="sm" variant="secondary" onPress={() => setConfirming(null)}>{t('common.cancel')}</Button>
        </View>
      </View>
    ) : (
      <Button size="sm" variant="secondary" disabled={locked} onPress={() => setConfirming(id)}>{label}</Button>
    )
  );

  const worktree = worktreeTarget(branchName, snapshot?.worktrees.find((tree) => tree.main)?.path || snapshot?.repositoryPath || state.repoPath);
  const isBranchForm = view === 'create-branch' || view === 'create-worktree';
  const actionTitle = gitAction(view)?.title;
  const title = actionTitle ? t(actionTitle) : t('git.operations');
  const detailBranch = (branch: string) => branch || t('git.noCommitDetached');

  return (
    <View className="gap-4">
      <Line>
        {isPrView
          ? t('git.execViaGithubApi', { detail: prSnapshot ? ` · ${detailBranch(prSnapshot.branch)}` : '' })
          : t('git.execDirectGit', { detail: snapshot ? ` · ${detailBranch(snapshot.currentBranch)}${snapshot.dirty ? ` · ${t('git.dirtyChanges')}` : ''}` : '' })}
      </Line>

      {state.failure ? (
        <Notice status={state.failure.unknown ? 'warning' : 'danger'} title={state.failure.error} description={state.failure.unknown ? t('git.unknownOutcome') : undefined}>
          <View className="flex-row">
            <Button size="sm" variant="secondary" disabled={unavailable || busy} onPress={() => onHandToAgent(state.failure?.id ?? view)}>{t('git.handToAgent')}</Button>
          </View>
        </Notice>
      ) : null}
      {!state.failure && state.outcomeUnknown ? <Notice status="warning" description={t('git.unknownOutcomeRetry')} /> : null}
      {viewState && !viewState.initialized ? <Notice description={t('git.notInitializedHint')} /> : null}
      {writingBlocked ? <Notice description={t('git.writingBlocked')} /> : null}
      {busy ? (
        <View accessibilityRole="progressbar" className="flex-row items-center gap-2">
          <Spinner size="small" />
          <Text size="sm" className="text-muted">{t('git.processing')}</Text>
        </View>
      ) : null}
      {state.output ? (
        <View className="rounded-xl bg-surface p-3" accessibilityLiveRegion="polite">
          <Text size="xs" className="font-mono" selectable>{state.output}</Text>
        </View>
      ) : null}

      {isPrView ? (
        <View className="gap-3">
          {prSnapshot?.initialized && !pr ? (
            <View className="gap-2">
              <Text size="sm">{prSnapshot.branch ? t('git.noPrOnBranch', { branch: prSnapshot.branch }) : t('git.noPrDetached')}</Text>
              <Button size="sm" variant="secondary" className="self-start" disabled={writingBlocked || busy} onPress={() => onChoose('create-pr')}>{t('git.createPrTitle')}</Button>
            </View>
          ) : null}
          {!prSnapshot && state.pullRequest.loading ? <Spinner className="self-start" /> : null}
          {state.pullRequest.error ? <Notice status="danger" description={state.pullRequest.error} /> : null}
          {pr ? (
            <View className={CARD}>
              <View className="flex-row items-start justify-between gap-3">
                <Text size="sm" className="min-w-0 flex-1 font-medium" selectable>#{pr.number} {pr.title}</Text>
                <Button size="sm" variant="outline" disabled={!externalHttpUrl(pr.url)} onPress={() => openPullRequest(pr.url)}>{t('git.open')}</Button>
              </View>
              <Line>{pr.headRef} → {pr.baseRef}{pr.draft ? ` · ${t('git.draft')}` : ''}</Line>
              <Line>
                {prStateLabel({ ...pr, draft: false }, t)} · {t('git.prChecksLine', { passing: pr.checks.passing, failing: pr.checks.failing, pending: pr.checks.pending, approved: pr.reviews.approved, changes: pr.reviews.changesRequested, comments: pr.reviews.commented })}
              </Line>
              <Line>
                {t('git.mergeStatus', { status: pr.mergeable === 'unknown' ? t('git.mergeStateUnknown') : pr.mergeable === 'mergeable' ? t('git.mergeable') : t('git.unmergeable', { detail: PR_MERGE_STATE_KEYS[pr.mergeState] ? `(${t(PR_MERGE_STATE_KEYS[pr.mergeState])})` : '' }) })}
                {pr.autoMergeMethod ? ` · ${t('git.autoMergeOn', { method: isMethod(pr.autoMergeMethod) ? t(METHOD_KEYS[pr.autoMergeMethod]) : pr.autoMergeMethod })}` : ''}
              </Line>
            </View>
          ) : null}
          {pr?.state === 'open' ? (
            <View className="flex-row flex-wrap gap-2">
              {pr.draft
                ? confirm('ready-pr', t('git.readyPrTitle'), { action: 'ready-pr' }, { hint: t('git.readyPrHint', { number: pr.number }) })
                : confirm('draft-pr', t('git.draftPrTitle'), { action: 'draft-pr' }, { hint: t('git.draftPrHint', { number: pr.number }) })}
              {confirm('close-pr', t('git.closePrTitle'), { action: 'close-pr' }, { danger: true, hint: t('git.closePrHint', { number: pr.number }) })}
            </View>
          ) : null}
          {pr?.state === 'closed' ? confirm('reopen-pr', t('git.reopenPr'), { action: 'reopen-pr' }, { hint: t('git.reopenPrHint', { number: pr.number }) }) : null}
          {pr?.state === 'open' ? (
            <View className={CARD}>
              <Text size="sm" className="font-medium">{t('git.merge')}</Text>
              {pr.autoMergeMethod
                ? confirm('disable-pr-auto-merge', t('git.disablePrAutoMergeTitle'), { action: 'disable-pr-auto-merge' }, { hint: t('git.disableAutoMergeHint') })
                : confirm('enable-pr-auto-merge', t('git.enablePrAutoMergeTitle'), { action: 'enable-pr-auto-merge', method }, { hint: t('git.enableAutoMergeHint'), methodPicker: true })}
              {confirm('merge-pr', t('git.mergePrTitle'), { action: 'merge-pr', method, headSha: pr.headSha }, { danger: true, hint: t('git.mergePrHint', { number: pr.number }), methodPicker: true })}
            </View>
          ) : null}
        </View>
      ) : null}

      {view === 'create-pr' ? (
        <View className="gap-3">
          <Text size="sm" className="text-muted">{t('git.createPrHint')}</Text>
          <Field label={t('git.repoLabel')} isRequired>
            <Input value={prRepository} onChangeText={setPrRepository} placeholder={t('git.repoPlaceholder')} accessibilityLabel={t('git.repoLabel')} autoCapitalize="none" autoCorrect={false} />
          </Field>
          <Field label={t('git.baseBranch')} isRequired>
            <Input value={prBase} onChangeText={setPrBase} placeholder={t('git.baseBranchPlaceholder')} accessibilityLabel={t('git.baseBranch')} autoCapitalize="none" autoCorrect={false} />
          </Field>
          <Field label={t('git.prTitleLabel')} isRequired>
            <Input value={prTitle} onChangeText={setPrTitle} placeholder={t('git.prTitlePlaceholder')} accessibilityLabel={t('git.prTitleLabel')} maxLength={256} />
          </Field>
          <Field label={t('git.prBodyLabel')}>
            <TextArea value={prBody} onChangeText={setPrBody} placeholder={t('git.prBodyPlaceholder')} accessibilityLabel={t('git.prBodyLabel')} />
          </Field>
          <Checkbox checked={prDraft} onCheckedChange={setPrDraft} label={t('git.createAsDraft')} />
          <View className="flex-row flex-wrap gap-2">
            <Button disabled={locked || Boolean(state.output) || !snapshot?.initialized || !snapshot.currentBranch || !prTitle.trim() || !prBase.trim() || !prRepository.trim()} onPress={() => {
                void run('create-pr', { action: 'create-pr', title: prTitle.trim(), body: prBody, baseBranch: prBase.trim(), repository: prRepository.trim(), draft: prDraft });
              }} loading={state.pending === 'create-pr'}>{t('git.createPrTitle')}</Button>
            {state.output ? (
              <Button variant="secondary" disabled={unavailable || busy} onPress={() => onHandToAgent('view-pr')}>{t('git.letAgentViewPr')}</Button>
            ) : null}
          </View>
        </View>
      ) : null}

      {isBranchForm ? (
        <View className="gap-3">
          <Field label={view === 'create-worktree' ? t('git.worktreeName') : t('git.newBranchName')} isRequired>
            <Input value={branchName} onChangeText={setBranchName} placeholder={view === 'create-worktree' ? t('git.worktreeNamePlaceholder') : 'codex/my-task'} accessibilityLabel={view === 'create-worktree' ? t('git.worktreeName') : t('git.newBranchName')} autoCapitalize="none" autoCorrect={false} />
          </Field>
          <Field label={t('git.startPoint')} hint={view === 'create-worktree'
            ? t('git.worktreeDerived', { branch: worktree?.branch || 'todex/…', path: worktree?.path || '…/todex/…' })
            : t('git.branchStays')}
          >
            <Input value={startPoint} onChangeText={setStartPoint} placeholder={t('git.startPointPlaceholder')} accessibilityLabel={t('git.startPoint')} autoCapitalize="none" autoCorrect={false} />
          </Field>
          <Button disabled={locked || !snapshot?.initialized || !branchName.trim() || (view === 'create-worktree' && !worktree)} onPress={() => {
              const start = startPoint.trim() ? { startPoint: startPoint.trim() } : {};
              if (view === 'create-worktree') {
                // As on the desktop, a created worktree opens as its own workspace.
                if (worktree) void run(view, { action: 'create-worktree', path: worktree.path, branchName: worktree.branch, ...start }).then((ok) => { if (ok) onOpenWorktree(worktree.path, true); });
              } else void run(view, { action: 'create-branch', branchName: branchName.trim(), ...start });
            }} loading={state.pending === view}>{title}</Button>
        </View>
      ) : null}

      {(view === 'list-branches' || view === 'switch-branch') && snapshot ? (
        <View className="gap-2">
          {snapshot.branches.length === 0 ? <Text size="sm" className="text-muted">{t('git.noBranches')}</Text> : snapshot.branches.map((branch) => (
            <View key={branch.name} className={`${CARD} flex-row items-center justify-between gap-3`}>
              <View className="min-w-0 flex-1 gap-0.5">
                <Text size="sm" selectable>{branch.name}{branch.current ? ` · ${t('git.currentBranch')}` : ''}{branch.remote ? ` · ${t('git.remoteBranch')}` : ''}</Text>
                {branch.worktreePath ? <Line>{branch.worktreePath}</Line> : null}
              </View>
              {view === 'switch-branch' && !branch.remote ? (
                <Button size="sm" variant="secondary" disabled={locked || snapshot.dirty || branch.current || Boolean(branch.worktreePath)} onPress={() => { void run(view, { action: 'switch-branch', branchName: branch.name }); }}>{t('git.switch')}</Button>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {(view === 'list-worktrees' || view === 'switch-worktree' || view === 'manage-worktrees') && snapshot ? (
        <View className="gap-2">
          {view === 'switch-worktree' ? <Text size="xs" className="text-muted">{t('git.switchWorktreeHint')}</Text> : null}
          {snapshot.worktrees.map((tree) => (
            <View key={tree.path} className={CARD}>
              <Text size="sm">{tree.branch || t('git.detachedHead')}{tree.current ? ` · ${t('git.currentBranch')}` : ''}{tree.main ? ` · ${t('git.mainWorktree')}` : ''}</Text>
              <Line>{tree.path}</Line>
              <Line>{!tree.accessible ? t('git.worktreeInaccessible') : tree.dirty ? t('git.dirtyChanges') : t('git.mergeStateClean')}{tree.locked ? ` · ${t('git.locked')}` : ''}</Line>
              {view === 'switch-worktree' ? (
                <Button size="sm" variant="secondary" className="self-start" loading={openingWorktree === tree.path} disabled={busy || Boolean(openingWorktree) || tree.current || !tree.accessible} onPress={() => onOpenWorktree(tree.path, false)}>{t('git.openWorktree')}</Button>
              ) : null}
              {view === 'manage-worktrees' ? removePath === tree.path ? (
                <View className="gap-2">
                  <Text size="sm">{t('git.removeWorktreeConfirm')}</Text>
                  <View className="flex-row gap-2">
                    <Button size="sm" variant="destructive" disabled={locked} onPress={() => { void run(view, { action: 'remove-worktree', path: tree.path }).then((ok) => { if (ok) setRemovePath(''); }); }}>{t('git.confirmRemove')}</Button>
                    <Button size="sm" variant="secondary" onPress={() => setRemovePath('')}>{t('common.cancel')}</Button>
                  </View>
                </View>
              ) : (
                <Button size="sm" variant="secondary" className="self-start" disabled={locked || tree.main || tree.current || tree.dirty || tree.locked || !tree.accessible} onPress={() => setRemovePath(tree.path)}>{t('git.removeWorktree')}</Button>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
      {!isPrView && !snapshot && state.workspace.loading ? <Spinner className="self-start" /> : null}
      {!isPrView && state.workspace.error ? <Notice status="danger" description={state.workspace.error} /> : null}
    </View>
  );
}
