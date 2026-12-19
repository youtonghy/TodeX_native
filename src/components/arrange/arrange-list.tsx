import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { useT } from '../../i18n';
import type { ArrangeEntry } from '../../session/arrange';
import { formatScheduleTime, scheduleTimeLeft } from '../../session/schedules';
import { Card } from '../card';
import { Icon, iconSource } from '../icon';
import { Tag } from '../tag';
import { Divider, Text } from '../text';

const MINUTE = 60_000;

/**
 * Every scheduled send in view, soonest first, with send now / reschedule / cancel / open
 * (the desktop's `ArrangeList`): interrupted ones can be rearmed, cancelled, or opened;
 * legacy task schedules can only be cancelled.
 */
export function ArrangeList({ entries, workspaceName, agentName, busyId, onSendNow, onReschedule, onCancel, onOpen, onSelect }: {
  entries: readonly ArrangeEntry[];
  workspaceName: (workspaceId: string) => string;
  agentName: (provider: string | undefined) => string | undefined;
  busyId?: string | null;
  onSendNow: (entry: ArrangeEntry) => void;
  onReschedule?: (entry: ArrangeEntry) => void;
  onCancel: (entry: ArrangeEntry) => void;
  onOpen: (entry: ArrangeEntry) => void;
  onSelect?: (entry: ArrangeEntry) => void;
}) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!entries.length) return undefined;
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, [entries.length]);

  return (
    <Card>
      <View className="flex-row items-center gap-2">
        <Text size="md" className="font-semibold text-foreground">{t('arrange.list')}</Text>
        <Tag>{entries.length}</Tag>
      </View>
      {entries.length === 0 ? (
        <View className="items-center gap-1.5 py-6">
          <Icon name="timer-outline" size={24} className="text-muted" />
          <Text size="sm" className="font-medium text-foreground">{t('arrange.listEmpty')}</Text>
          <Text size="xs" className="text-center text-muted">{t('arrange.listEmptyHintTouch')}</Text>
        </View>
      ) : (
        <View className="gap-3">
          {entries.map((entry, index) => {
            const at = Date.parse(entry.at ?? '');
            const agent = agentName(entry.provider);
            const meta = [
              workspaceName(entry.workspaceId),
              agent,
              entry.kind === 'legacy' ? t('arrange.legacy') : entry.task ? null : t('arrange.noTask'),
            ].filter(Boolean).join(' · ');
            const left = Number.isFinite(at) ? scheduleTimeLeft(at - now) : null;
            const busy = busyId === entry.id;
            return (
              <View key={entry.id} className="gap-2.5">
                {index > 0 ? <Divider /> : null}
                <Pressable
                  accessibilityRole="button"
                  disabled={!onSelect}
                  onPress={() => onSelect?.(entry)}
                  className="flex-row items-start justify-between gap-3 active:opacity-70"
                >
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text size="sm" numberOfLines={2} className="font-medium text-foreground">{entry.title}</Text>
                    {meta ? <Text size="xs" numberOfLines={1} className="text-muted">{meta}</Text> : null}
                  </View>
                  <View className="shrink-0 items-end gap-0.5">
                    <Text size="xs" className={`font-medium tabular-nums ${entry.interrupted ? 'text-destructive' : 'text-foreground'}`}>
                      {Number.isFinite(at) ? formatScheduleTime(new Date(at)) : ''}
                    </Text>
                    <Text size="xs" className={entry.interrupted ? 'text-destructive' : 'text-muted'}>
                      {entry.interrupted ? t('schedule.tooltipInterrupted') : left ? t(left.key, left.params) : ''}
                    </Text>
                  </View>
                </Pressable>
                <View className="flex-row flex-wrap items-center justify-end gap-1.5">
                  {entry.kind === 'conversation' && !entry.interrupted ? (
                    <Button size="sm" variant="secondary" disabled={busy} onPress={() => onSendNow(entry)}>
                      {t('schedule.sendNow')}
                    </Button>
                  ) : null}
                  {entry.kind === 'conversation' && onReschedule ? (
                    <Button size="sm" variant={entry.interrupted ? 'secondary' : 'outline'} disabled={busy} onPress={() => onReschedule(entry)}>
                      {entry.interrupted ? t('schedule.rearm') : t('schedule.reschedule')}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" disabled={busy} onPress={() => onCancel(entry)}>
                    {t('schedule.cancel')}
                  </Button>
                  {entry.conversation ? (
                    <Button size="icon" variant="ghost" accessibilityLabel={t('arrange.open')} icon={iconSource('open-outline')} onPress={() => onOpen(entry)} />
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      )}
    </Card>
  );
}
