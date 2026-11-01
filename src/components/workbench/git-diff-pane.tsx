import { Alert, Button, Spinner, Typography } from 'heroui-native';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { useT } from '../../i18n';
import { links } from '../../session/links';
import { readGitWorkingTreeDiff, type GitWorkingTreeDiff } from '../../session/workspaceData';
import { useLinkStatus } from '../../session/useLinks';
import { Icon } from '../icon';

type DiffState = { status: 'idle' | 'loading' | 'ready' | 'error'; diff: GitWorkingTreeDiff | null; error: string };

function lineClass(line: string): string {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) return 'text-muted';
  if (line.startsWith('+')) return 'text-success';
  if (line.startsWith('-')) return 'text-danger';
  if (line.startsWith('@@')) return 'text-accent';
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
        <Typography.Paragraph type="body-xs" color="muted" numberOfLines={1} className="flex-1">
          {baseLabel || state.diff?.repositoryPath || workspacePath}
        </Typography.Paragraph>
        <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('workbench.refreshGitDiff')} isDisabled={!open || state.status === 'loading'} onPress={() => { void load(); }}>
          <Icon name="refresh" size={18} className="text-foreground" />
        </Button>
      </View>
      {!workspacePath ? (
        <Typography.Paragraph type="body-sm" color="muted" className="p-4">{t('workbench.noWorkspace')}</Typography.Paragraph>
      ) : state.status === 'error' ? (
        <View className="p-3">
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content><Alert.Description>{state.error}</Alert.Description></Alert.Content>
          </Alert>
        </View>
      ) : state.status === 'loading' && !state.diff ? (
        <View className="flex-1 items-center justify-center gap-2">
          <Spinner />
          <Typography.Paragraph type="body-sm" color="muted">{t('aside.diffLoading')}</Typography.Paragraph>
        </View>
      ) : !open && !state.diff ? (
        <Typography.Paragraph type="body-sm" color="muted" className="p-4">{t('workbench.disconnected')}</Typography.Paragraph>
      ) : (
        <FlatList
          className="flex-1"
          contentContainerClassName="px-3 py-2"
          data={lines}
          keyExtractor={(_, index) => String(index)}
          renderItem={({ item }) => <Text selectable className={`font-mono text-[12px] leading-[17px] ${lineClass(item)}`}>{item || ' '}</Text>}
          initialNumToRender={60}
          windowSize={12}
          ListEmptyComponent={state.status === 'ready' ? <Typography.Paragraph type="body-sm" color="muted">{t('aside.noDiff')}</Typography.Paragraph> : undefined}
          ListFooterComponent={state.diff?.truncated ? <Typography.Paragraph type="body-xs" className="pt-2 text-warning">{t('aside.diffTruncated')}</Typography.Paragraph> : undefined}
        />
      )}
    </View>
  );
}
