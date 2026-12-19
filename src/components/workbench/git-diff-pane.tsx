import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Text as NativeText, View } from 'react-native';
import { useT } from '../../i18n';
import { workbenchCache } from '../../session';
import { gitRepoOptions, readGitScan, retryWhenBusy, type GitRepoOption } from '../../session/git';
import { gitRepoChoices } from '../../session/gitPanel';
import { links } from '../../session/links';
import { readGitWorkingTreeDiff, type GitWorkingTreeDiff } from '../../session/workspaceData';
import { useLinkStatus } from '../../session/useLinks';
import { iconSource } from '../icon';
import { Notice } from '../notice';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem } from '@todex/beui/beui/components/menu';
import { MenuButton } from '../menu-button';
import { Button } from '@todex/beui/beui/components/button';
import { Spinner } from '../spinner';
import { Text } from '../text';

type DiffState = { status: 'idle' | 'loading' | 'ready' | 'error'; diff: GitWorkingTreeDiff | null; error: string };

const diffKeyExtractor = (_: string, index: number) => String(index);

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) return 'text-muted';
  if (line.startsWith('+')) return 'text-success';
  if (line.startsWith('-')) return 'text-destructive';
  if (line.startsWith('@@')) return 'text-foreground font-semibold';
  return 'text-foreground';
}

const DiffLine = memo(function DiffLine({ line }: { line: string }) {
  return <NativeText selectable className={`font-mono text-[12px] leading-[17px] ${lineClass(line)}`}>{line || ' '}</NativeText>;
});

const renderDiffLine = ({ item }: { item: string }) => <DiffLine line={item} />;

/**
 * The working-tree diff of the workspace's repository, read when the tab
 * opens and on refresh (the desktop reads it on a conversation change, then
 * on demand). A workspace with several repositories diffs the one picked in
 * the Git menu (the desktop's `selectedGitRepoByWorkspace`), and can switch here.
 */
export function GitDiffPane({ backendId, workspacePath }: { backendId: string; workspacePath: string }) {
  const t = useT();
  const link = useLinkStatus(backendId);
  const [state, setState] = useState<DiffState>(() => {
    const cached = workspacePath ? workbenchCache.getGitDiff(backendId, workspacePath) : null;
    return cached ? { status: 'ready', diff: cached.value, error: '' } : { status: 'idle', diff: null, error: '' };
  });
  const open = link.phase === 'open';

  const [repos, setRepos] = useState<GitRepoOption[]>([]);
  const [repoPath, setRepoPath] = useState('');
  const choiceKey = `${backendId}:${workspacePath}`;
  const generationRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const initialLoadedRef = useRef(false);

  useEffect(() => () => {
    controllerRef.current?.abort();
  }, []);

  const load = useCallback(async (pick?: string, force = false) => {
    const handle = links.link(backendId);
    if (!handle || !workspacePath) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const generation = ++generationRef.current;
    const fetcher = (request: Parameters<typeof handle.fetch>[0]) => handle.fetch(request);
    let target = pick ?? repoPath;
    if (!target) {
      const cachedScan = !force ? workbenchCache.getGitScan(backendId, workspacePath) : null;
      const [stored, scanned] = await Promise.all([
        gitRepoChoices.get(choiceKey),
        cachedScan?.fresh
          ? Promise.resolve(cachedScan.value)
          : retryWhenBusy(() => readGitScan(fetcher, workspacePath, controller.signal), controller.signal)
            .then((items) => {
              workbenchCache.setGitScan(backendId, workspacePath, items);
              return items;
            })
            .catch(() => cachedScan?.value ?? null),
      ]);
      if (generation !== generationRef.current || controller.signal.aborted) return;
      const { options, selected } = gitRepoOptions(workspacePath, '', null, scanned, stored);
      setRepos(options.filter((option) => !option.uninitialized));
      target = selected || workspacePath;
      setRepoPath(target);
    }
    const cachedDiff = !force ? workbenchCache.getGitDiff(backendId, target) : null;
    if (cachedDiff) {
      setState({ status: 'ready', diff: cachedDiff.value, error: '' });
      if (cachedDiff.fresh) return;
    } else {
      setState((current) => ({ ...current, status: 'loading', error: '' }));
    }
    try {
      const diff = await retryWhenBusy(() => readGitWorkingTreeDiff(fetcher, target), controller.signal);
      workbenchCache.setGitDiff(backendId, target, diff);
      if (generation !== generationRef.current || controller.signal.aborted) return;
      setState({ status: 'ready', diff, error: '' });
    } catch (error) {
      if (generation !== generationRef.current || controller.signal.aborted || cachedDiff) return;
      setState((current) => ({ ...current, status: 'error', error: error instanceof Error ? error.message : t('workbench.gitDiffFailed') }));
    }
  }, [backendId, workspacePath, repoPath, choiceKey, t]);

  const pickRepo = (path: string) => {
    gitRepoChoices.set(choiceKey, path);
    setRepoPath(path);
    void load(path, false);
  };
  const currentRepo = repos.find((repo) => repo.path === repoPath);

  useEffect(() => {
    if (!open || initialLoadedRef.current) return;
    initialLoadedRef.current = true;
    void load();
  }, [open, load]);

  const lines = useMemo(() => (state.diff?.diff ? state.diff.diff.replace(/\n$/, '').split('\n') : []), [state.diff]);
  const base = state.diff?.base?.slice(0, 7) ?? '';
  const baseLabel = state.diff?.baseRef === 'upstream' ? t('aside.diffBaseUpstream', { sha: base })
    : state.diff?.baseRef === 'head' ? t('aside.diffBaseHead', { sha: base })
      : state.diff?.baseRef === 'empty' ? t('aside.diffBaseEmpty') : '';

  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-2 border-b border-border px-3">
        {repos.length > 1 ? (
          <Menu>
            <MenuButton size="sm" variant="outline" accessibilityLabel={t('git.selectRepository')} className="max-w-40" startIcon={iconSource('git-branch-outline')}>
              {currentRepo?.name ?? repoPath}
            </MenuButton>
            <MenuContent width={300}>
              <MenuRadioGroup value={repoPath} onValueChange={pickRepo}>
                {repos.map((repo) => (
                  <MenuRadioItem key={repo.path} value={repo.path}>{repo.changedFiles ? `${repo.name} · ${repo.changedFiles}` : repo.name}</MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        ) : null}
        <Text size="xs" numberOfLines={1} className="flex-1 text-muted">
          {baseLabel || state.diff?.repositoryPath || repoPath || workspacePath}
        </Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.refreshGitDiff')} disabled={!open || state.status === 'loading'} onPress={() => { void load(undefined, true); }} icon={iconSource('refresh')} />
      </View>
      {!workspacePath ? (
        <Text size="sm" className="p-4 text-muted">{t('workbench.noWorkspace')}</Text>
      ) : state.status === 'error' ? (
        <View className="p-3">
          <Notice status="danger" description={state.error} />
        </View>
      ) : state.status === 'loading' && !state.diff ? (
        <View className="flex-1 items-center justify-center gap-2">
          <Spinner />
          <Text size="sm" className="text-muted">{t('aside.diffLoading')}</Text>
        </View>
      ) : !open && !state.diff ? (
        <Text size="sm" className="p-4 text-muted">{t('workbench.disconnected')}</Text>
      ) : (
        <FlatList
          className="flex-1"
          contentContainerClassName="px-3 py-2"
          data={lines}
          keyExtractor={diffKeyExtractor}
          renderItem={renderDiffLine}
          initialNumToRender={40}
          maxToRenderPerBatch={40}
          windowSize={11}
          ListEmptyComponent={state.status === 'ready' ? <Text size="sm" className="text-muted">{t('aside.noDiff')}</Text> : undefined}
          ListFooterComponent={state.diff?.truncated ? <Text size="xs" className="pt-2 text-warning">{t('aside.diffTruncated')}</Text> : undefined}
        />
      )}
    </View>
  );
}
