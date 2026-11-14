import type { ConversationSchedule } from '@todex/protocol/v2';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { formatScheduleTime, scheduleTimeLeft, scheduleTimeProblem } from '../../session/schedules';
import { Dialog } from '../dialog';
import { Icon } from '../icon';
import { Button, ButtonSpinner, ButtonText } from '../ui/button';
import { Text } from '../ui/text';
import { ScheduleTimePicker } from './schedule-time-picker';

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
          <Button variant="ghost" size="sm" onPress={onClose}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          <Button size="sm" isDisabled={busy || problem !== null} onPress={() => {
            setBusy(true);
            void onConfirm(at).then((ok) => { setBusy(false); if (ok) onClose(); });
          }}>
            {busy ? <ButtonSpinner /> : null}
            <ButtonText>{t('schedule.save')}</ButtonText>
          </Button>
        </>
      )}
    >
      <ScheduleTimePicker value={at} onChange={setAt} timeZoneName={timeZoneName} />
      {problem ? <Text variant="body-2" className="text-destructive">{problem === 'past' ? t('kanban.schedulePast') : t('schedule.tooFar')}</Text> : null}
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
    <View className={`gap-2 rounded-2xl bg-background-secondary-default p-3.5 ${schedule.interrupted ? 'border border-destructive/40' : ''}`}>
      <View className="flex-row items-start gap-2">
        <Icon name="timer-outline" size={16} className={`mt-0.5 ${schedule.interrupted ? 'text-text-error-primary' : 'text-accent-600'}`} />
        <View className="min-w-0 flex-1">
          <Text variant="body-2" weight="medium" tone={schedule.interrupted ? 'danger' : 'primary'}>
            {schedule.interrupted ? t('schedule.interrupted') : t('schedule.banner', { at: formatScheduleTime(at) })}
          </Text>
          {!schedule.interrupted ? (
            <Text variant="caption-1" tone="secondary">{`${t(left.key, left.params)} · ${t('schedule.held', { count: heldCount })}`}</Text>
          ) : null}
        </View>
      </View>
      <View className="flex-row flex-wrap justify-end gap-2">
        {!schedule.interrupted ? (
          <Button size="sm" variant="secondary" isDisabled={busy || heldCount === 0} onPress={() => run(onSendNow)}>
            <ButtonText>{t('schedule.sendNow')}</ButtonText>
          </Button>
        ) : null}
        <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => setRescheduling(true)}>
          <ButtonText>{schedule.interrupted ? t('schedule.rearm') : t('schedule.reschedule')}</ButtonText>
        </Button>
        <Button size="sm" variant="ghost" isDisabled={busy} onPress={() => run(onCancel)}>
          <ButtonText>{t('schedule.cancel')}</ButtonText>
        </Button>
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
    </View>
  );
}
