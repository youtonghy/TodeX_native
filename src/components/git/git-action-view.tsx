import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { externalHttpUrl, type GitPullRequestMethod, type GitWorkspaceOperation } from '../../session/git';
import { gitAction, PR_VIEW_ACTIONS, worktreeTarget, type GitActionId } from '../../session/gitActions';
import type { GitPanel, GitPanelState } from '../../session/gitPanel';
import { Field } from '../field';
import { Notice } from '../notice';
import { Button, ButtonSpinner, ButtonText } from '../ui/button';
import { Checkbox, CheckboxIcon, CheckboxIndicator, CheckboxLabel } from '../ui/checkbox';
import { Input, InputField } from '../ui/input';
import { Spinner } from '../ui/spinner';
import { Tabs, TabsTrigger, TabsTriggerText } from '../ui/tabs';
import { Text } from '../ui/text';
import { Textarea, TextareaInput } from '../ui/textarea';
import { openPullRequest, PR_MERGE_STATE_KEYS, prStateLabel } from './git-overview';

// One direct action of the Git menu, after the desktop `GitActionsModal`'s
// action views. Confirmations are inline (the sheet is a native modal, which
// gluestack's overlays would sit behind).

const METHODS: readonly GitPullRequestMethod[] = ['merge', 'squash', 'rebase'];
const METHOD_KEYS = { merge: 'git.methodMerge', squash: 'git.methodSquash', rebase: 'git.methodRebase' } as const;
const isMethod = (value: string | undefined): value is GitPullRequestMethod => value === 'merge' || value === 'squash' || value === 'rebase';

const CARD = 'gap-2 rounded-xl bg-background-secondary-default p-3';

function Line({ children }: { children: ReactNode }) {
  return <Text variant="caption-1" className="text-text-secondary" selectable>{children}</Text>;
}

export function GitActionView({ view, panel, state, writingBlocked, unavailable, onChoose, onHandToAgent }: {
  view: GitActionId;
  panel: GitPanel;
  state: GitPanelState;
  /** The conversation is running or sending: no writes. */
  writingBlocked: boolean;
  /** No connection or no agent to hand work to. */
  unavailable: boolean;
  onChoose: (id: GitActionId) => void;
  onHandToAgent: (id: GitActionId) => void;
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
        <Text variant="body-2">{options.hint}</Text>
        {options.methodPicker ? (
          <View className="gap-1.5">
            <Text variant="caption-1" className="text-text-secondary">{t('git.mergeMethod')}</Text>
            <Tabs value={method} onValueChange={(next) => { if (isMethod(next)) setMethod(next); }} className="self-start">
              {METHODS.map((item) => <TabsTrigger key={item} value={item}><TabsTriggerText>{t(METHOD_KEYS[item])}</TabsTriggerText></TabsTrigger>)}
            </Tabs>
          </View>
        ) : null}
        <View className="flex-row gap-2">
          <Button size="sm" variant={options.danger ? 'destructive' : 'default'} isDisabled={locked} onPress={() => { void run(id, operation).then((ok) => { if (ok) setConfirming(null); }); }}>
            <ButtonText>{t('git.confirmLabel', { label })}</ButtonText>
          </Button>
          <Button size="sm" variant="secondary" onPress={() => setConfirming(null)}><ButtonText>{t('common.cancel')}</ButtonText></Button>
        </View>
      </View>
    ) : (
      <Button size="sm" variant="secondary" isDisabled={locked} onPress={() => setConfirming(id)}><ButtonText>{label}</ButtonText></Button>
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
            <Button size="sm" variant="secondary" isDisabled={unavailable || busy} onPress={() => onHandToAgent(state.failure?.id ?? view)}>
              <ButtonText>{t('git.handToAgent')}</ButtonText>
            </Button>
          </View>
        </Notice>
      ) : null}
      {!state.failure && state.outcomeUnknown ? <Notice status="warning" description={t('git.unknownOutcomeRetry')} /> : null}
      {viewState && !viewState.initialized ? <Notice description={t('git.notInitializedHint')} /> : null}
      {writingBlocked ? <Notice description={t('git.writingBlocked')} /> : null}
      {busy ? (
        <View accessibilityRole="progressbar" className="flex-row items-center gap-2">
          <Spinner size="small" />
          <Text variant="body-2" className="text-text-secondary">{t('git.processing')}</Text>
        </View>
      ) : null}
      {state.output ? (
        <View className="rounded-xl bg-background-secondary-default p-3" accessibilityLiveRegion="polite">
          <Text variant="caption-1" className="font-mono" selectable>{state.output}</Text>
        </View>
      ) : null}

      {isPrView ? (
        <View className="gap-3">
          {prSnapshot?.initialized && !pr ? (
            <View className="gap-2">
              <Text variant="body-2">{prSnapshot.branch ? t('git.noPrOnBranch', { branch: prSnapshot.branch }) : t('git.noPrDetached')}</Text>
              <Button size="sm" variant="secondary" className="self-start" isDisabled={writingBlocked || busy} onPress={() => onChoose('create-pr')}>
                <ButtonText>{t('git.createPrTitle')}</ButtonText>
              </Button>
            </View>
          ) : null}
          {!prSnapshot && state.pullRequest.loading ? <Spinner className="self-start" /> : null}
          {state.pullRequest.error ? <Notice status="danger" description={state.pullRequest.error} /> : null}
          {pr ? (
            <View className={CARD}>
              <View className="flex-row items-start justify-between gap-3">
                <Text variant="body-2" weight="medium" className="min-w-0 flex-1" selectable>#{pr.number} {pr.title}</Text>
                <Button size="sm" variant="outline" isDisabled={!externalHttpUrl(pr.url)} onPress={() => openPullRequest(pr.url)}><ButtonText>{t('git.open')}</ButtonText></Button>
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
              <Text variant="body-2" weight="medium">{t('git.merge')}</Text>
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
          <Text variant="body-2" className="text-text-secondary">{t('git.createPrHint')}</Text>
          <Field label={t('git.repoLabel')} isRequired>
            <Input><InputField value={prRepository} onChangeText={setPrRepository} placeholder={t('git.repoPlaceholder')} accessibilityLabel={t('git.repoLabel')} autoCapitalize="none" autoCorrect={false} /></Input>
          </Field>
          <Field label={t('git.baseBranch')} isRequired>
            <Input><InputField value={prBase} onChangeText={setPrBase} placeholder={t('git.baseBranchPlaceholder')} accessibilityLabel={t('git.baseBranch')} autoCapitalize="none" autoCorrect={false} /></Input>
          </Field>
          <Field label={t('git.prTitleLabel')} isRequired>
            <Input><InputField value={prTitle} onChangeText={setPrTitle} placeholder={t('git.prTitlePlaceholder')} accessibilityLabel={t('git.prTitleLabel')} maxLength={256} /></Input>
          </Field>
          <Field label={t('git.prBodyLabel')}>
            <Textarea><TextareaInput value={prBody} onChangeText={setPrBody} placeholder={t('git.prBodyPlaceholder')} accessibilityLabel={t('git.prBodyLabel')} /></Textarea>
          </Field>
          <Checkbox value="draft" isChecked={prDraft} onChange={setPrDraft}>
            <CheckboxIndicator><CheckboxIcon /></CheckboxIndicator>
            <CheckboxLabel>{t('git.createAsDraft')}</CheckboxLabel>
          </Checkbox>
          <View className="flex-row flex-wrap gap-2">
            <Button
              isDisabled={locked || Boolean(state.output) || !snapshot?.initialized || !snapshot.currentBranch || !prTitle.trim() || !prBase.trim() || !prRepository.trim()}
              onPress={() => {
                void run('create-pr', { action: 'create-pr', title: prTitle.trim(), body: prBody, baseBranch: prBase.trim(), repository: prRepository.trim(), draft: prDraft });
              }}
            >
              {state.pending === 'create-pr' ? <ButtonSpinner /> : null}
              <ButtonText>{t('git.createPrTitle')}</ButtonText>
            </Button>
            {state.output ? (
              <Button variant="secondary" isDisabled={unavailable || busy} onPress={() => onHandToAgent('view-pr')}><ButtonText>{t('git.letAgentViewPr')}</ButtonText></Button>
            ) : null}
          </View>
        </View>
      ) : null}

      {isBranchForm ? (
        <View className="gap-3">
          <Field label={view === 'create-worktree' ? t('git.worktreeName') : t('git.newBranchName')} isRequired>
            <Input>
              <InputField
                value={branchName}
                onChangeText={setBranchName}
                placeholder={view === 'create-worktree' ? t('git.worktreeNamePlaceholder') : 'codex/my-task'}
                accessibilityLabel={view === 'create-worktree' ? t('git.worktreeName') : t('git.newBranchName')}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </Input>
          </Field>
          <Field label={t('git.startPoint')} hint={view === 'create-worktree'
            ? t('git.worktreeDerived', { branch: worktree?.branch || 'todex/…', path: worktree?.path || '…/todex/…' })
            : t('git.branchStays')}
          >
            <Input><InputField value={startPoint} onChangeText={setStartPoint} placeholder={t('git.startPointPlaceholder')} accessibilityLabel={t('git.startPoint')} autoCapitalize="none" autoCorrect={false} /></Input>
          </Field>
          <Button
            isDisabled={locked || !snapshot?.initialized || !branchName.trim() || (view === 'create-worktree' && !worktree)}
            onPress={() => {
              const start = startPoint.trim() ? { startPoint: startPoint.trim() } : {};
              if (view === 'create-worktree') {
                if (worktree) void run(view, { action: 'create-worktree', path: worktree.path, branchName: worktree.branch, ...start });
              } else void run(view, { action: 'create-branch', branchName: branchName.trim(), ...start });
            }}
          >
            {state.pending === view ? <ButtonSpinner /> : null}
            <ButtonText>{title}</ButtonText>
          </Button>
        </View>
      ) : null}

      {(view === 'list-branches' || view === 'switch-branch') && snapshot ? (
        <View className="gap-2">
          {snapshot.branches.length === 0 ? <Text variant="body-2" className="text-text-secondary">{t('git.noBranches')}</Text> : snapshot.branches.map((branch) => (
            <View key={branch.name} className={`${CARD} flex-row items-center justify-between gap-3`}>
              <View className="min-w-0 flex-1 gap-0.5">
                <Text variant="body-2" selectable>{branch.name}{branch.current ? ` · ${t('git.currentBranch')}` : ''}{branch.remote ? ` · ${t('git.remoteBranch')}` : ''}</Text>
                {branch.worktreePath ? <Line>{branch.worktreePath}</Line> : null}
              </View>
              {view === 'switch-branch' && !branch.remote ? (
                <Button size="sm" variant="secondary" isDisabled={locked || snapshot.dirty || branch.current || Boolean(branch.worktreePath)} onPress={() => { void run(view, { action: 'switch-branch', branchName: branch.name }); }}>
                  <ButtonText>{t('git.switch')}</ButtonText>
                </Button>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}

      {(view === 'list-worktrees' || view === 'manage-worktrees') && snapshot ? (
        <View className="gap-2">
          {snapshot.worktrees.map((tree) => (
            <View key={tree.path} className={CARD}>
              <Text variant="body-2">{tree.branch || t('git.detachedHead')}{tree.current ? ` · ${t('git.currentBranch')}` : ''}{tree.main ? ` · ${t('git.mainWorktree')}` : ''}</Text>
              <Line>{tree.path}</Line>
              <Line>{!tree.accessible ? t('git.worktreeInaccessible') : tree.dirty ? t('git.dirtyChanges') : t('git.mergeStateClean')}{tree.locked ? ` · ${t('git.locked')}` : ''}</Line>
              {view === 'manage-worktrees' ? removePath === tree.path ? (
                <View className="gap-2">
                  <Text variant="body-2">{t('git.removeWorktreeConfirm')}</Text>
                  <View className="flex-row gap-2">
                    <Button size="sm" variant="destructive" isDisabled={locked} onPress={() => { void run(view, { action: 'remove-worktree', path: tree.path }).then((ok) => { if (ok) setRemovePath(''); }); }}>
                      <ButtonText>{t('git.confirmRemove')}</ButtonText>
                    </Button>
                    <Button size="sm" variant="secondary" onPress={() => setRemovePath('')}><ButtonText>{t('common.cancel')}</ButtonText></Button>
                  </View>
                </View>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  className="self-start"
                  isDisabled={locked || tree.main || tree.current || tree.dirty || tree.locked || !tree.accessible}
                  onPress={() => setRemovePath(tree.path)}
                >
                  <ButtonText>{t('git.removeWorktree')}</ButtonText>
                </Button>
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
