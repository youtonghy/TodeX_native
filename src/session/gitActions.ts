import { t, type MessageKey } from '../i18n';

// The desktop Git menu's actions (`session/gitAgentActions.ts`): `direct` ones
// call the backend's fixed operations, `agent` ones hand the task to the
// conversation's agent with the desktop's prompt.

export type GitActionId =
  | 'init' | 'commit' | 'commit-and-push' | 'push'
  | 'list-branches' | 'create-branch' | 'switch-branch'
  | 'list-worktrees' | 'create-worktree' | 'switch-worktree' | 'manage-worktrees'
  | 'handoff'
  | 'create-pr' | 'view-pr' | 'explain-pr'
  | 'fix-pr-comments' | 'fix-pr-checks' | 'resolve-pr-conflicts' | 'fix-pr-all'
  | 'merge-pr' | 'enable-pr-auto-merge' | 'disable-pr-auto-merge'
  | 'manage-pr' | 'draft-pr' | 'ready-pr' | 'close-pr' | 'reopen-pr';

export type GitActionGroupId = 'repository' | 'branches' | 'worktrees' | 'collaboration' | 'pull-requests' | 'pr-fixes' | 'pr-merge' | 'pr-management';

export type GitAction = { id: GitActionId; mode: 'direct' | 'agent'; title: MessageKey; description: MessageKey };
export type GitActionGroup = { id: GitActionGroupId; title: MessageKey; actions: readonly GitAction[] };

const action = (id: GitActionId, mode: GitAction['mode'], title: MessageKey, description: MessageKey): GitAction => ({ id, mode, title, description });

/** The desktop's groups and order. */
export const GIT_ACTION_GROUPS: readonly GitActionGroup[] = [
  { id: 'repository', title: 'git.groupRepository', actions: [
    action('init', 'direct', 'git.initTitle', 'git.initDesc'),
    action('commit', 'agent', 'git.commitTitle', 'git.commitDesc'),
    action('commit-and-push', 'agent', 'git.commitAndPushTitle', 'git.commitAndPushDesc'),
    action('push', 'direct', 'git.pushTitle', 'git.pushDesc'),
  ] },
  { id: 'branches', title: 'git.groupBranches', actions: [
    action('list-branches', 'direct', 'git.listBranchesTitle', 'git.listBranchesDesc'),
    action('create-branch', 'direct', 'git.createBranchTitle', 'git.createBranchDesc'),
    action('switch-branch', 'direct', 'git.switchBranchTitle', 'git.switchBranchDesc'),
  ] },
  { id: 'worktrees', title: 'git.groupWorktrees', actions: [
    action('list-worktrees', 'direct', 'git.listWorktreesTitle', 'git.listWorktreesDesc'),
    action('create-worktree', 'direct', 'git.createWorktreeTitle', 'git.createWorktreeDesc'),
    action('switch-worktree', 'direct', 'git.switchWorktreeTitle', 'git.switchWorktreeDesc'),
    action('manage-worktrees', 'direct', 'git.manageWorktreesTitle', 'git.manageWorktreesDesc'),
  ] },
  { id: 'collaboration', title: 'git.groupCollaboration', actions: [
    action('handoff', 'agent', 'git.handoffTitle', 'git.handoffDesc'),
  ] },
  { id: 'pull-requests', title: 'git.groupPullRequests', actions: [
    action('create-pr', 'direct', 'git.createPrTitle', 'git.createPrDesc'),
    action('view-pr', 'direct', 'git.viewPrTitle', 'git.viewPrDesc'),
    action('explain-pr', 'agent', 'git.explainPrTitle', 'git.explainPrDesc'),
  ] },
  { id: 'pr-fixes', title: 'git.groupPrFixes', actions: [
    action('fix-pr-comments', 'agent', 'git.fixPrCommentsTitle', 'git.fixPrCommentsDesc'),
    action('fix-pr-checks', 'agent', 'git.fixPrChecksTitle', 'git.fixPrChecksDesc'),
    action('resolve-pr-conflicts', 'agent', 'git.resolvePrConflictsTitle', 'git.resolvePrConflictsDesc'),
    action('fix-pr-all', 'agent', 'git.fixPrAllTitle', 'git.fixPrAllDesc'),
  ] },
  { id: 'pr-merge', title: 'git.groupPrMerge', actions: [
    action('merge-pr', 'direct', 'git.mergePrTitle', 'git.mergePrDesc'),
    action('enable-pr-auto-merge', 'direct', 'git.enablePrAutoMergeTitle', 'git.enablePrAutoMergeDesc'),
    action('disable-pr-auto-merge', 'direct', 'git.disablePrAutoMergeTitle', 'git.disablePrAutoMergeDesc'),
  ] },
  { id: 'pr-management', title: 'git.groupPrManagement', actions: [
    action('manage-pr', 'agent', 'git.managePrTitle', 'git.managePrDesc'),
    action('draft-pr', 'direct', 'git.draftPrTitle', 'git.draftPrDesc'),
    action('ready-pr', 'direct', 'git.readyPrTitle', 'git.readyPrDesc'),
    action('close-pr', 'direct', 'git.closePrTitle', 'git.closePrDesc'),
    action('reopen-pr', 'direct', 'git.reopenPrTitle', 'git.reopenPrDesc'),
  ] },
];

export const GIT_ACTIONS: readonly GitAction[] = GIT_ACTION_GROUPS.flatMap((group) => group.actions);

export function gitAction(id: GitActionId): GitAction | undefined {
  return GIT_ACTIONS.find((item) => item.id === id);
}

/** Actions shown in the pull request view (the desktop's `prViewActions`); those but view change the PR. */
export const PR_VIEW_ACTIONS: ReadonlySet<GitActionId> = new Set<GitActionId>(['view-pr', 'close-pr', 'reopen-pr', 'draft-pr', 'ready-pr', 'merge-pr', 'enable-pr-auto-merge', 'disable-pr-auto-merge']);

const PROMPTS: Record<GitActionId, MessageKey> = {
  init: 'git.initPrompt',
  commit: 'git.commitPrompt',
  'commit-and-push': 'git.commitAndPushPrompt',
  push: 'git.pushPrompt',
  'list-branches': 'git.listBranchesPrompt',
  'create-branch': 'git.createBranchPrompt',
  'switch-branch': 'git.switchBranchPrompt',
  'list-worktrees': 'git.listWorktreesPrompt',
  'create-worktree': 'git.createWorktreePrompt',
  'switch-worktree': 'git.switchWorktreePrompt',
  'manage-worktrees': 'git.manageWorktreesPrompt',
  handoff: 'git.handoffPrompt',
  'create-pr': 'git.createPrPrompt',
  'view-pr': 'git.viewPrPrompt',
  'explain-pr': 'git.explainPrPrompt',
  'fix-pr-comments': 'git.fixPrCommentsPrompt',
  'fix-pr-checks': 'git.fixPrChecksPrompt',
  'resolve-pr-conflicts': 'git.resolvePrConflictsPrompt',
  'fix-pr-all': 'git.fixPrAllPrompt',
  'merge-pr': 'git.mergePrPrompt',
  'enable-pr-auto-merge': 'git.enablePrAutoMergePrompt',
  'disable-pr-auto-merge': 'git.disablePrAutoMergePrompt',
  'manage-pr': 'git.managePrPrompt',
  'draft-pr': 'git.draftPrPrompt',
  'ready-pr': 'git.readyPrPrompt',
  'close-pr': 'git.closePrPrompt',
  'reopen-pr': 'git.reopenPrPrompt',
};

export type GitPromptContext = { workspacePath: string; workspaceName?: string };

/** The task an agent action sends (the desktop's `buildGitAgentPrompt`). */
export function buildGitAgentPrompt(id: GitActionId, context: GitPromptContext): string {
  if (!context.workspacePath.trim()) throw new Error(t('git.needWorkspacePath'));
  const name = context.workspaceName?.trim();
  const scope = name ? `${t('git.promptWorkspaceName', { name: JSON.stringify(name) })}\n` : '';
  const prScope = id !== 'create-pr' && (id.endsWith('-pr') || id.includes('-pr-')) ? `\n\n${t('git.promptPrScope')}` : '';
  return `${scope}${t('git.promptWorkspacePath', { path: JSON.stringify(context.workspacePath) })}\n\n${t(PROMPTS[id])}${prScope}`;
}

export type GitHubPromptItem =
  | { kind: 'issue'; number: number; title: string; url: string }
  | { kind: 'run'; id: number; runNumber: number; workflow: string; title: string; branch: string; headSha: string; url: string };

/** Hands an issue or a failed Actions run to the agent (the desktop's `buildGitHubItemPrompt`). */
export function buildGitHubItemPrompt(item: GitHubPromptItem, context: GitPromptContext): string {
  if (!context.workspacePath.trim()) throw new Error(t('git.needWorkspacePath'));
  const name = context.workspaceName?.trim();
  const scope = [
    ...(name ? [t('git.promptWorkspaceName', { name: JSON.stringify(name) })] : []),
    t('git.promptWorkspacePath', { path: JSON.stringify(context.workspacePath) }),
  ].join('\n');
  const request = item.kind === 'issue'
    ? t('git.issuePrompt', { number: item.number, title: item.title, url: item.url })
    : t('git.runPrompt', {
      workflow: item.workflow, run: item.runNumber, title: item.title, branch: item.branch,
      sha: item.headSha.slice(0, 12), url: item.url, id: item.id,
    });
  return `${scope}\n\n${request}`;
}

export type GitFailure = { id: GitActionId; operation?: object; error: string; unknown: boolean };

/** Hands a failed direct action to the agent (the desktop's `buildGitFailurePrompt`). */
export function buildGitFailurePrompt(context: GitPromptContext, failure: GitFailure): string {
  if (!context.workspacePath.trim()) throw new Error(t('git.needWorkspacePath'));
  const found = gitAction(failure.id);
  return [
    t('git.failureTitle', { title: found ? t(found.title) : failure.id }),
    t('git.failurePath', { path: JSON.stringify(context.workspacePath) }),
    ...(context.workspaceName ? [t('git.failureWorkspace', { name: JSON.stringify(context.workspaceName) })] : []),
    ...(failure.operation ? [t('git.failureParams', { params: JSON.stringify(failure.operation) })] : []),
    t('git.failureError', { error: JSON.stringify(failure.error) }),
    failure.unknown ? t('git.failureUnknown') : t('git.failureCheck'),
    t('git.failureGuidance'),
  ].join('\n');
}

/**
 * A new worktree's branch and path from the name typed (the desktop's
 * `GitActionsModal`): branch `todex/<name>`, checked out at
 * `<parent of the main worktree>/todex/<name>`.
 */
export function worktreeTarget(name: string, mainWorktreePath: string): { branch: string; path: string } | null {
  const clean = name.trim().replace(/^\/+|\/+$/g, '').replace(/^todex\//, '');
  const base = mainWorktreePath.replace(/[\\/]+$/, '').replace(/[\\/][^\\/]+$/, '');
  if (!clean || !base) return null;
  return { branch: `todex/${clean}`, path: `${base}/todex/${clean}` };
}
