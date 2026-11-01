import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Text as NativeText, View } from 'react-native';
import { useT } from '../../i18n';
import { links } from '../../session/links';
import { readGitWorkingTreeDiff, type GitWorkingTreeDiff } from '../../session/workspaceData';
import { useLinkStatus } from '../../session/useLinks';
import { Icon } from '../icon';
import { Notice } from '../notice';
import { Button } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';

type DiffState = { status: 'idle' | 'loading' | 'ready' | 'error'; diff: GitWorkingTreeDiff | null; error: string };

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) return 'text-muted-foreground';
  if (line.startsWith('+')) return 'text-success';
  if (line.startsWith('-')) return 'text-destructive';
  if (line.startsWith('@@')) return 'text-foreground font-semibold';
  return 'text-foreground';
}

/**
 * The workspace repository's working-tree diff, read when the tab opens and on
 * refresh (the desktop reads it on a conversation change, then on demand).
 */
export function GitDiffPane({ backendId, workspacePath }: { backendId: string; workspacePath: string }) {
  const t = useT();
  const link = useLinkStatus(backendId);
  const [state, setState] = useState<DiffState>({ status: 'idle', diff: null, error: '' });
  const open = link.phase === 'open';

  const load = useCallback(async () => {
    const handle = links.link(backendId);
    if (!handle || !workspacePath) return;
    setState((current) => ({ ...current, status: 'loading', error: '' }));
    try {
      const diff = await readGitWorkingTreeDiff((request) => handle.fetch(request), workspacePath);
      setState({ status: 'ready', diff, error: '' });
    } catch (error) {
      setState((current) => ({ ...current, status: 'error', error: error instanceof Error ? error.message : t('workbench.gitDiffFailed') }));
    }
  }, [backendId, workspacePath, t]);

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
      <View className="h-11 flex-row items-center gap-2 border-b border-border px-3">
        <Text size="xs" numberOfLines={1} className="flex-1 text-muted-foreground">
          {baseLabel || state.diff?.repositoryPath || workspacePath}
        </Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.refreshGitDiff')} isDisabled={!open || state.status === 'loading'} onPress={() => { void load(); }}>
          <Icon name="refresh" size={18} className="text-foreground" />
        </Button>
      </View>
      {!workspacePath ? (
        <Text size="sm" className="p-4 text-muted-foreground">{t('workbench.noWorkspace')}</Text>
      ) : state.status === 'error' ? (
        <View className="p-3">
          <Notice status="danger" description={state.error} />
        </View>
      ) : state.status === 'loading' && !state.diff ? (
        <View className="flex-1 items-center justify-center gap-2">
          <Spinner />
          <Text size="sm" className="text-muted-foreground">{t('aside.diffLoading')}</Text>
        </View>
      ) : !open && !state.diff ? (
        <Text size="sm" className="p-4 text-muted-foreground">{t('workbench.disconnected')}</Text>
      ) : (
        <FlatList
          className="flex-1"
          contentContainerClassName="px-3 py-2"
          data={lines}
          keyExtractor={(_, index) => String(index)}
          renderItem={({ item }) => <NativeText selectable className={`font-mono text-[12px] leading-[17px] ${lineClass(item)}`}>{item || ' '}</NativeText>}
          initialNumToRender={60}
          windowSize={12}
          ListEmptyComponent={state.status === 'ready' ? <Text size="sm" className="text-muted-foreground">{t('aside.noDiff')}</Text> : undefined}
          ListFooterComponent={state.diff?.truncated ? <Text size="xs" className="pt-2 text-warning">{t('aside.diffTruncated')}</Text> : undefined}
        />
      )}
    </View>
  );
}
