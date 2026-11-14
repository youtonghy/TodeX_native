import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Text as NativeText, View } from 'react-native';
import { useT } from '../../i18n';
import { gitRepoOptions, readGitScan, type GitRepoOption } from '../../session/git';
import { gitRepoChoices } from '../../session/gitPanel';
import { links } from '../../session/links';
import { readGitWorkingTreeDiff, type GitWorkingTreeDiff } from '../../session/workspaceData';
import { useLinkStatus } from '../../session/useLinks';
import { Icon } from '../icon';
import { Notice } from '../notice';
import { Button } from '../ui/button';
import { Menu, MenuItem, MenuItemLabel } from '../ui/menu';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';

type DiffState = { status: 'idle' | 'loading' | 'ready' | 'error'; diff: GitWorkingTreeDiff | null; error: string };

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) return 'text-text-secondary';
  if (line.startsWith('+')) return 'text-success';
  if (line.startsWith('-')) return 'text-destructive';
  if (line.startsWith('@@')) return 'text-text-primary font-semibold';
  return 'text-text-primary';
}

/**
 * The working-tree diff of the workspace's repository, read when the tab
 * opens and on refresh (the desktop reads it on a conversation change, then
 * on demand). A workspace with several repositories diffs the one picked in
 * the Git menu (the desktop's `selectedGitRepoByWorkspace`), and can switch here.
 */
export function GitDiffPane({ backendId, workspacePath }: { backendId: string; workspacePath: string }) {
  const t = useT();
  const link = useLinkStatus(backendId);
  const [state, setState] = useState<DiffState>({ status: 'idle', diff: null, error: '' });
  const open = link.phase === 'open';

  const [repos, setRepos] = useState<GitRepoOption[]>([]);
  const [repoPath, setRepoPath] = useState('');
  const choiceKey = `${backendId}:${workspacePath}`;

  const load = useCallback(async (pick?: string) => {
    const handle = links.link(backendId);
    if (!handle || !workspacePath) return;
    const fetcher = (request: Parameters<typeof handle.fetch>[0]) => handle.fetch(request);
    setState((current) => ({ ...current, status: 'loading', error: '' }));
    let target = pick ?? repoPath;
    if (!target) {
      // Without the scan the diff still reads the workspace's own repository.
      const scanned = await readGitScan(fetcher, workspacePath).catch(() => null);
      const { options, selected } = gitRepoOptions(workspacePath, '', null, scanned, await gitRepoChoices.get(choiceKey));
      setRepos(options.filter((option) => !option.uninitialized));
      target = selected || workspacePath;
      setRepoPath(target);
    }
    try {
      const diff = await readGitWorkingTreeDiff(fetcher, target);
      setState({ status: 'ready', diff, error: '' });
    } catch (error) {
      setState((current) => ({ ...current, status: 'error', error: error instanceof Error ? error.message : t('workbench.gitDiffFailed') }));
    }
  }, [backendId, workspacePath, repoPath, choiceKey, t]);

  const pickRepo = (path: string) => {
    gitRepoChoices.set(choiceKey, path);
    setRepoPath(path);
    void load(path);
  };
  const currentRepo = repos.find((repo) => repo.path === repoPath);

  useEffect(() => {
    if (open && state.status === 'idle') void load();
  }, [open, state.status, load]);

  const lines = useMemo(() => (state.diff?.diff ? state.diff.diff.replace(/\n$/, '').split('\n') : []), [state.diff]);
  const base = state.diff?.base?.slice(0, 7) ?? '';
  const baseLabel = state.diff?.baseRef === 'upstream' ? t('aside.diffBaseUpstream', { sha: base })
    : state.diff?.baseRef === 'head' ? t('aside.diffBaseHead', { sha: base })
      : state.diff?.baseRef === 'empty' ? t('aside.diffBaseEmpty') : '';

  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-2 border-b border-separator-border px-3">
        {repos.length > 1 ? (
          <Menu
            placement="bottom left"
            className="max-w-80"
            trigger={(triggerProps) => (
              <Button {...triggerProps} size="sm" variant="outline" accessibilityLabel={t('git.selectRepository')} className="max-w-40">
                <Icon name="git-branch-outline" size={14} className="text-text-primary" />
                <Text variant="caption-1" numberOfLines={1}>{currentRepo?.name ?? repoPath}</Text>
              </Button>
            )}
          >
            {repos.map((repo) => (
              <MenuItem key={repo.path} textValue={repo.name} onPress={() => pickRepo(repo.path)} className="min-w-0 gap-2 px-3 py-2.5">
                <Icon name={repo.path === repoPath ? 'checkmark' : 'git-branch-outline'} size={16} className="text-text-primary" />
                <MenuItemLabel className="text-sm" numberOfLines={1}>{repo.changedFiles ? `${repo.name} · ${repo.changedFiles}` : repo.name}</MenuItemLabel>
              </MenuItem>
            ))}
          </Menu>
        ) : null}
        <Text variant="caption-1" numberOfLines={1} className="flex-1 text-text-secondary">
          {baseLabel || state.diff?.repositoryPath || repoPath || workspacePath}
        </Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.refreshGitDiff')} isDisabled={!open || state.status === 'loading'} onPress={() => { void load(); }}>
          <Icon name="refresh" size={18} className="text-text-primary" />
        </Button>
      </View>
      {!workspacePath ? (
        <Text variant="body-2" className="p-4 text-text-secondary">{t('workbench.noWorkspace')}</Text>
      ) : state.status === 'error' ? (
        <View className="p-3">
          <Notice status="danger" description={state.error} />
        </View>
      ) : state.status === 'loading' && !state.diff ? (
        <View className="flex-1 items-center justify-center gap-2">
          <Spinner />
          <Text variant="body-2" className="text-text-secondary">{t('aside.diffLoading')}</Text>
        </View>
      ) : !open && !state.diff ? (
        <Text variant="body-2" className="p-4 text-text-secondary">{t('workbench.disconnected')}</Text>
      ) : (
        <FlatList
          className="flex-1"
          contentContainerClassName="px-3 py-2"
          data={lines}
          keyExtractor={(_, index) => String(index)}
          renderItem={({ item }) => <NativeText selectable className={`font-mono text-[12px] leading-[17px] ${lineClass(item)}`}>{item || ' '}</NativeText>}
          initialNumToRender={60}
          windowSize={12}
          ListEmptyComponent={state.status === 'ready' ? <Text variant="body-2" className="text-text-secondary">{t('aside.noDiff')}</Text> : undefined}
          ListFooterComponent={state.diff?.truncated ? <Text variant="caption-1" className="pt-2 text-warning">{t('aside.diffTruncated')}</Text> : undefined}
        />
      )}
    </View>
  );
}
