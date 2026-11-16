import type { ConversationSchedule } from '@todex/protocol/v2';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { formatScheduleTime, scheduleTimeLeft, scheduleTimeProblem } from '../../session/schedules';
import { Dialog } from '../dialog';
import { Icon } from '../icon';
import { ScheduleTimePicker } from './schedule-time-picker';
import { Button } from '../beui/beui/components/button';
import { Card } from '../card';
import { Text } from '../text';

const MINUTE = 60_000;

/** The current time, every minute while `active` (the desktop's `useNow`). */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** Changes a schedule's time, or sets one again after an interruption (the desktop dialog in reschedule mode). */
export function RescheduleDialog({ open, initial, timeZoneName, onClose, onConfirm }: {
  open: boolean;
  initial: Date;
  timeZoneName?: string;
  onClose: () => void;
  onConfirm: (at: Date) => Promise<boolean>;
}) {
  const t = useT();
  const [at, setAt] = useState(initial);
  const [busy, setBusy] = useState(false);
  const problem = scheduleTimeProblem(at);
  return (
    <Dialog
      isOpen={open}
      onClose={onClose}
      title={t('schedule.rescheduleTitle')}
      actions={(
        <>
          <Button variant="ghost" size="sm" onPress={onClose}>{t('common.cancel')}</Button>
          <Button size="sm" disabled={busy || problem !== null} onPress={() => {
            setBusy(true);
            void onConfirm(at).then((ok) => { setBusy(false); if (ok) onClose(); });
          }} loading={busy}>{t('schedule.save')}</Button>
        </>
      )}
    >
      <ScheduleTimePicker value={at} onChange={setAt} timeZoneName={timeZoneName} />
      {problem ? <Text size="sm" className="text-destructive">{problem === 'past' ? t('kanban.schedulePast') : t('schedule.tooFar')}</Text> : null}
    </Dialog>
  );
}

/**
 * Above the composer of a scheduled conversation (the desktop's
 * `ConversationScheduleBar`): when it sends and how many messages wait, then
 * send now, change time and cancel. An interrupted schedule (the backend
 * restarted and lost the held messages) offers to set a time again.
 */
export function ScheduleBar({ schedule, heldCount, timeZoneName, onSendNow, onReschedule, onCancel }: {
  schedule: ConversationSchedule;
  heldCount: number;
  timeZoneName?: string;
  onSendNow: () => Promise<boolean>;
  onReschedule: (at: Date) => Promise<boolean>;
  onCancel: () => Promise<boolean>;
}) {
  const t = useT();
  const now = useNow(!schedule.interrupted);
  const [rescheduling, setRescheduling] = useState(false);
  const [busy, setBusy] = useState(false);
  const at = new Date(schedule.at);
  const left = scheduleTimeLeft(at.getTime() - now);
  const run = (action: () => Promise<boolean>) => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };
  return (
    <Card size="sm" className={`gap-2 ${schedule.interrupted ? 'border-destructive/50' : ''}`}>
      <View className="flex-row items-start gap-2">
        <Icon name="timer-outline" size={16} className={`mt-0.5 ${schedule.interrupted ? 'text-destructive' : 'text-primary'}`} />
        <View className="min-w-0 flex-1">
          <Text size="sm" className={`font-medium ${schedule.interrupted ? 'text-destructive' : ''}`}>
            {schedule.interrupted ? t('schedule.interrupted') : t('schedule.banner', { at: formatScheduleTime(at) })}
          </Text>
          {!schedule.interrupted ? (
            <Text size="xs" className="text-muted">{`${t(left.key, left.params)} · ${t('schedule.held', { count: heldCount })}`}</Text>
          ) : null}
        </View>
      </View>
      <View className="flex-row flex-wrap justify-end gap-2">
        {!schedule.interrupted ? (
          <Button size="sm" variant="secondary" disabled={busy || heldCount === 0} onPress={() => run(onSendNow)}>{t('schedule.sendNow')}</Button>
        ) : null}
        <Button size="sm" variant="secondary" disabled={busy} onPress={() => setRescheduling(true)}>{schedule.interrupted ? t('schedule.rearm') : t('schedule.reschedule')}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onPress={() => run(onCancel)}>{t('schedule.cancel')}</Button>
      </View>
      {rescheduling ? (
        <RescheduleDialog
          open
          initial={schedule.interrupted || at.getTime() <= now ? new Date(now + 60 * MINUTE) : at}
          timeZoneName={timeZoneName}
          onClose={() => setRescheduling(false)}
          onConfirm={onReschedule}
        />
      ) : null}
    </Card>
  );
}
