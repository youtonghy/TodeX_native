import { providerDisplayName, type ProviderKind } from '@todex/protocol/v2';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { useT } from '../../i18n';
import { workbenchCache } from '../../session';
import { readGitStatus, retryWhenBusy, type GitStatusSummary } from '../../session/git';
import { links } from '../../session/links';
import { BottomSheet, BottomSheetTitle } from '../bottom-sheet';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { iconSource } from '../icon';
import { Spinner } from '../spinner';
import { Text } from '../text';
import { useThemeColors } from '../use-theme-colors';

type GitRead = { status: 'loading' } | { status: 'ready'; data: GitStatusSummary } | { status: 'error' };

/**
 * The desktop's `ConversationHeaderDetails` in its compact form, the only one
 * that fits a phone's header: the title, the agent, the workspace's name and
 * path and its Git status (read while the sheet is open), with the Git menu
 * one tap away.
 */
export function HeaderDetailsSheet({ isOpen, onClose, backendId, title, provider, workspaceName, workspacePath, onOpenGit }: {
  isOpen: boolean;
  onClose: () => void;
  backendId: string;
  title: string;
  provider: ProviderKind;
  workspaceName: string;
  workspacePath: string;
  onOpenGit?: () => void;
}) {
  const t = useT();
  const [muted] = useThemeColors(['muted']);
  const [attempt, setAttempt] = useState(0);

  return (
    <BottomSheet isOpen={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <BottomSheetTitle className="mb-1">{title}</BottomSheetTitle>
      <View className="gap-4">
        <View className="flex-row items-center gap-2 self-start rounded-full bg-surface px-3 py-1">
          <ProviderIcon provider={provider} color={muted} size={14} />
          <Text size="sm">{providerDisplayName(provider, 'Agent')}</Text>
        </View>
        {workspacePath ? (
          <View className="gap-1">
            <Text size="sm" className="font-medium">{workspaceName || workspacePath}</Text>
            <Text size="xs" className="text-muted" selectable>{workspacePath}</Text>
          </View>
        ) : null}
        {workspacePath ? (
          <View className="gap-2">
            {isOpen ? <GitStatusLine key={attempt} backendId={backendId} workspacePath={workspacePath} onRetry={() => setAttempt((count) => count + 1)} /> : null}
            {onOpenGit ? (
              <Button variant="outline" size="sm" className="self-start" startIcon={iconSource('git-branch-outline')} onPress={() => { onClose(); onOpenGit(); }}>{t('app.githubActions')}</Button>
            ) : null}
          </View>
        ) : null}
      </View>
    </BottomSheet>
  );
}

/** The workspace's Git status, read once per mount (reusing recent SWR cache when fresh). */
function GitStatusLine({ backendId, workspacePath, onRetry }: { backendId: string; workspacePath: string; onRetry: () => void }) {
  const t = useT();
  const [git, setGit] = useState<GitRead>(() => {
    const cached = workbenchCache.getGitStatus(backendId, workspacePath);
    return cached ? { status: 'ready', data: cached.value } : { status: 'loading' };
  });
  useEffect(() => {
    const cached = workbenchCache.getGitStatus(backendId, workspacePath);
    if (cached?.fresh) return;
    const handle = links.link(backendId);
    const controller = new AbortController();
    const read = handle
      ? retryWhenBusy(() => readGitStatus((request) => handle.fetch(request), workspacePath, controller.signal), controller.signal)
      : Promise.reject(new Error('not connected'));
    read.then(
      (data) => {
        workbenchCache.setGitStatus(backendId, workspacePath, data);
        setGit({ status: 'ready', data });
      },
      () => { if (!controller.signal.aborted && !cached) setGit({ status: 'error' }); },
    );
    return () => controller.abort();
  }, [backendId, workspacePath]);

  const summary = (data: GitStatusSummary) => {
    const branch = data.branch || t('git.detachedHead');
    const truncated = data.statsTruncated ? t('git.partialStats') : '';
    return data.worktreeKind
      ? t('git.statusSummary', { branch, worktree: data.worktreeKind === 'linked' ? t('git.linkedWorktree') : t('git.mainWorktree'), count: data.changedFiles, additions: data.additions, deletions: data.deletions, truncated })
      : t('git.statusSummaryRepo', { branch, count: data.changedFiles, additions: data.additions, deletions: data.deletions, truncated });
  };

  if (git.status === 'loading') {
    return <View className="flex-row items-center gap-2"><Spinner size="small" /><Text size="sm" className="text-muted">{t('git.reading')}</Text></View>;
  }
  if (git.status === 'error') {
    return (
      <View className="flex-row items-center gap-2">
        <Text size="sm" className="flex-1 text-warning">{t('git.statusUnavailable')}</Text>
        <Button size="sm" variant="ghost" onPress={onRetry}>{t('common.retry')}</Button>
      </View>
    );
  }
  return git.data.initialized
    ? <Text size="sm" selectable>{summary(git.data)}</Text>
    : <Text size="sm" className="text-muted">{t('git.notInitialized')}</Text>;
}
