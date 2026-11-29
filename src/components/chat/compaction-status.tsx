import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import type { ChatSession } from '../../session/chat';
import { useStore } from '../../session/store';
import { Button } from '@todex/beui/beui/components/button';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Spinner } from '../spinner';
import { Text } from '../text';

/**
 * Context compaction above the composer (the desktop's `ConversationRunStatus`):
 * a line while it runs, a toast when one this screen saw running ends, and a
 * dismissible suggestion once the window nears full, except for agents that
 * compact by themselves (Codex). Reads only the runtime's compaction state.
 */
export function CompactionStatus({ session, automatic, onCompact }: {
  session: ChatSession;
  /** The agent compacts on its own when the window fills. */
  automatic: boolean;
  /** Compacts now; absent where the agent cannot or not now. */
  onCompact?: () => void;
}) {
  const t = useT();
  const notify = useNotify();
  const status = useStore(session.state, (state) => state.runtime?.compaction.status ?? 'idle');
  const error = useStore(session.state, (state) => state.runtime?.compaction.error);
  const recommended = useStore(session.state, (state) => state.runtime?.compaction.recommended === true);
  const [dismissed, setDismissed] = useState(false);
  // Only an end this screen saw coming is announced: history replayed on open is not news.
  const sawRunning = useRef(false);
  useEffect(() => {
    if (status === 'running') {
      sawRunning.current = true;
      return;
    }
    if (!sawRunning.current) return;
    sawRunning.current = false;
    if (status === 'completed') notify({ status: 'success', title: t('runStatus.compactionDone') });
    else if (status === 'failed') notify({ status: 'danger', title: t('runStatus.compactionFailed'), description: error });
  }, [status, error, notify, t]);
  // A new suggestion shows again after the last one was dismissed.
  const [suggestion, setSuggestion] = useState(recommended);
  if (suggestion !== recommended) {
    setSuggestion(recommended);
    if (recommended) setDismissed(false);
  }

  if (status === 'running') {
    return (
      <View accessibilityRole="progressbar" className="flex-row items-center gap-2 px-1">
        <Spinner size="small" />
        <Text size="sm" className="text-muted">{t('runStatus.compacting')}</Text>
      </View>
    );
  }
  if (!recommended || automatic || dismissed) return null;
  return (
    <Notice status="accent" description={t('runStatus.compactionSuggested')} onClose={() => setDismissed(true)} closeLabel={t('common.close')}>
      {onCompact ? <Button size="sm" variant="secondary" className="self-start" onPress={onCompact}>{t('chat.compactTitle')}</Button> : null}
    </Notice>
  );
}
