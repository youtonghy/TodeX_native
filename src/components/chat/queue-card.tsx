import type { FollowUpQueueState } from '@todex/protocol/conversationRuntime';
import { memo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import type { QueueEdit } from '../../session/chat';
import { queueControls } from '../../session/followUps';
import { Button } from '@todex/beui/beui/components/button';
import { Card } from '../card';
import { Icon } from '../icon';
import { Text } from '../text';

/**
 * Messages the backend holds until the running turn ends (the desktop's
 * `ConversationControls` queue card): one line with the count and why it
 * waits, which opens to the messages, each removable. Pause and resume
 * follow the desktop's rules; a scheduled conversation's banner sends its
 * held messages, so here they are only listed.
 */
export const QueueCard = memo(function QueueCard({ queue, running, canPause, scheduled, onEdit }: {
  queue: FollowUpQueueState;
  running: boolean;
  /** The backend can pause its queue on request (`backendQueueControl`). */
  canPause: boolean;
  scheduled: boolean;
  onEdit: (edit: QueueEdit, itemId?: string) => Promise<boolean>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!queue.items.length) return null;
  const controls = queueControls(queue, running, canPause);
  const edit = (kind: QueueEdit, itemId?: string) => {
    setBusy(true);
    void onEdit(kind, itemId).finally(() => setBusy(false));
  };
  const status = scheduled ? null
    : controls.pauseReason ? t(`controls.backendPaused.${controls.pauseReason}`, { time: controls.resetLabel })
      : t('controls.sendWhenDone');
  return (
    <Card size="sm" className="gap-2">
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((value) => !value)}
          className="min-w-0 flex-1 flex-row items-center gap-2"
        >
          <Icon name="layers-outline" size={16} className={controls.pauseReason ? 'text-warning' : 'text-primary'} />
          <Text size="sm" className="min-w-0 flex-1" numberOfLines={open ? undefined : 1}>
            <Text size="sm" className="font-medium">{t('controls.backendQueue', { count: queue.items.length })}</Text>
            {status ? <Text size="sm" className="text-muted">{` · ${status}`}</Text> : null}
          </Text>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} className="text-muted" />
        </Pressable>
      </View>
      {open ? (
        <View className="gap-2">
          {controls.pauseReason === 'start_failed' && queue.pauseMessage ? (
            <Text size="xs" className="text-destructive" selectable>{queue.pauseMessage}</Text>
          ) : null}
          {queue.items.map((item, index) => (
            <View key={item.id} className="flex-row items-start gap-2">
              <Text size="xs" className="w-5 text-right text-muted" style={{ fontVariant: ['tabular-nums'] }}>{`${index + 1}.`}</Text>
              <View className="min-w-0 flex-1">
                <Text size="sm" numberOfLines={2}>{item.text.trim() || t('controls.pendingMessage')}</Text>
                {item.contentCount || item.skills.length ? (
                  <Text size="xs" className="text-muted" numberOfLines={1}>
                    {[item.contentCount ? t('controls.queuedContent', { count: item.contentCount }) : '',
                      item.skills.length ? `Skill · ${item.skills.join(', ')}` : ''].filter(Boolean).join(' · ')}
                  </Text>
                ) : null}
              </View>
              <Button size="sm" variant="ghost" disabled={busy} accessibilityLabel={t('controls.removeQueued', { text: item.text })} onPress={() => edit('remove', item.id)}>
                {t('controls.remove')}
              </Button>
            </View>
          ))}
          <View className="flex-row flex-wrap justify-end gap-2">
            {!scheduled && controls.canPause ? <Button size="sm" variant="secondary" disabled={busy} onPress={() => edit('pause')}>{t('controls.pauseQueue')}</Button> : null}
            {!scheduled && controls.canResume ? <Button size="sm" variant="secondary" disabled={busy} onPress={() => edit('resume')}>{t('controls.resumeSend')}</Button> : null}
            <Button size="sm" variant="ghost" disabled={busy} onPress={() => edit('clear')}>{t('controls.clearQueue')}</Button>
          </View>
        </View>
      ) : null}
    </Card>
  );
});
