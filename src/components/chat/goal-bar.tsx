import type { RuntimeGoal } from '@todex/protocol/conversationRuntime';
import { memo, useState } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import type { GoalAction } from '../../session/composerSuggestions';
import { Button } from '@todex/beui/beui/components/button';
import { formatTokens } from '../format';
import { Notice, type NoticeStatus } from '../notice';

const GOAL_STATUS: Record<string, NoticeStatus> = {
  active: 'accent', paused: 'default', complete: 'success', blocked: 'warning', usageLimited: 'warning', budgetLimited: 'warning',
};
const STATUS_LABELS: Record<string, MessageKey> = {
  active: 'goal.status.active',
  paused: 'goal.status.paused',
  blocked: 'goal.status.blocked',
  usageLimited: 'goal.status.usageLimited',
  budgetLimited: 'goal.status.budgetLimited',
  complete: 'goal.status.complete',
};

/**
 * The goal the agent pursues on its own across turns (Codex goals), above the
 * composer (the desktop's `ConversationGoalBar`): the objective, its status and
 * what it used so far, then pause or resume, and clear.
 */
export const GoalBar = memo(function GoalBar({ goal, onChange }: {
  goal: RuntimeGoal;
  /** Resolves once the backend answered; the bar follows the next `goal.updated`. */
  onChange: (action: Exclude<GoalAction, 'set'>) => Promise<boolean>;
}) {
  const t = useT();
  const [pending, setPending] = useState(false);
  const run = (action: Exclude<GoalAction, 'set'>) => {
    setPending(true);
    void onChange(action).finally(() => setPending(false));
  };
  const label = STATUS_LABELS[goal.status];
  const usage = t('goal.usage', { tokens: formatTokens(goal.tokensUsed), minutes: Math.round(goal.timeUsedSeconds / 60) });
  return (
    <Notice status={GOAL_STATUS[goal.status] ?? 'accent'} title={t('goal.title', { objective: goal.objective })} description={`${label ? t(label) : goal.status} · ${usage}`}>
      <View className="flex-row flex-wrap gap-2">
        {goal.status === 'complete' ? null : goal.status === 'active' ? (
          <Button size="sm" variant="secondary" disabled={pending} onPress={() => run('pause')}>{t('goal.pause')}</Button>
        ) : (
          <Button size="sm" variant="secondary" disabled={pending} onPress={() => run('resume')}>{t('goal.resume')}</Button>
        )}
        <Button size="sm" variant="ghost" disabled={pending} onPress={() => run('clear')}>{t('goal.clear')}</Button>
      </View>
    </Notice>
  );
});
