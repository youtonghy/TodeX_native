import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { usageLog } from '../../session';
import type { UsageRecord } from '@todex/protocol/mobileParity';
import { useStore } from '../../session/store';
import { ACTIVITY_WEEKS, taskActivity, type ActivityCell } from '../../session/taskActivity';
import { Text } from '../text';

const NO_RECORDS: UsageRecord[] = [];
const GAP = 2;
/** Fill per tier (0 = no turns), the theme's primary at rising strength. */
const TIER_FILL = ['bg-surface', 'bg-primary/20', 'bg-primary/40', 'bg-primary/60', 'bg-primary/80', 'bg-primary'];

/**
 * The task's activity heatmap (the desktop's BoardUI `TaskActivity`): one
 * cell per day over the last 38 weeks, Monday at the top, coloured by the
 * agent turns run in the conversations of the task and its subtasks. Turns
 * come from this device's usage records (`session/taskActivity.ts`). Cells
 * have no hover here: tapping one names its day and count below.
 */
export function TaskActivity({ backendId, conversationIds }: { backendId: string; conversationIds: readonly string[] }) {
  const t = useT();
  const records = useStore(usageLog.byBackend, (state) => state[backendId] ?? NO_RECORDS);
  const key = conversationIds.join('\n');
  // Recomputed when the records or the linked conversations change; the day changes with the screen.
  const grid = useMemo(() => taskActivity(key ? key.split('\n') : [], records), [key, records]);
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<ActivityCell | null>(null);
  const size = width ? Math.max(4, Math.floor((width - GAP * (ACTIVITY_WEEKS - 1)) / ACTIVITY_WEEKS)) : 0;

  return (
    <View accessibilityLabel={t('kanban.activity')} className="gap-3 rounded-2xl bg-surface/40 p-4">
      <View className="gap-0.5">
        <Text size="sm" className="text-muted">{t('kanban.activity')}</Text>
        <Text size="lg" className="font-semibold tabular-nums text-foreground">{t('kanban.activityTotal', { count: grid.total })}</Text>
      </View>
      <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ gap: GAP }}>
        {/* Plain views under one touch target: 266 pressables would cost more than the grid. */}
        <Pressable
          accessibilityRole="image"
          accessibilityLabel={t('kanban.activityTotal', { count: grid.total })}
          onPress={(event) => {
            if (!size) return;
            const column = Math.min(ACTIVITY_WEEKS - 1, Math.max(0, Math.floor(event.nativeEvent.locationX / (size + GAP))));
            const row = Math.min(6, Math.max(0, Math.floor(event.nativeEvent.locationY / (size + GAP))));
            const cell = grid.rows[row]?.[column];
            setPicked(cell && !cell.future ? cell : null);
          }}
          style={{ gap: GAP }}
        >
          {size ? grid.rows.map((row, index) => (
            <View key={index} className="flex-row" style={{ gap: GAP }} pointerEvents="none">
              {row.map((cell) => (
                <View
                  key={cell.date}
                  style={{ width: size, height: size, borderRadius: Math.max(1, size / 4) }}
                  className={cell.future ? 'bg-transparent' : TIER_FILL[cell.tier] ?? 'bg-surface'}
                />
              ))}
            </View>
          )) : null}
        </Pressable>
        <View className="flex-row justify-between">
          <Text size="xs" className="text-muted">{grid.start}</Text>
          <Text size="xs" className="text-muted">{t('kanban.activityToday')}</Text>
        </View>
      </View>
      <Text size="xs" className="text-muted">
        {picked
          ? picked.count ? t('kanban.activityOn', { count: picked.count, date: picked.date }) : t('kanban.activityNone', { date: picked.date })
          : t('kanban.activityLocal')}
      </Text>
    </View>
  );
}
