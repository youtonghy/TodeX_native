import type { RuntimePlan } from '@todex/protocol/conversationRuntime';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { planProgress, type PlanRow } from '../../session/plan';
import { Collapsible } from '../collapsible';
import { Icon } from '../icon';
import { ProgressRing } from '../progress-ring';
import { Spinner } from '../spinner';
import { Text } from '../text';

function StepMark({ state }: { state: PlanRow['state'] }) {
  if (state === 'done') return <Icon name="checkmark-circle" size={16} className="text-success" />;
  if (state === 'active') return <Spinner size={14} colorClassName="text-primary" />;
  return <Icon name="ellipse-outline" size={16} className="text-muted" />;
}

/** The agent's latest plan for the current turn, above the composer (the desktop's ConversationPlanBar). */
export function PlanBar({ plan }: { plan: RuntimePlan }) {
  const t = useT();
  const { rows, done, total } = planProgress(plan);
  return (
    <Collapsible
      defaultOpen
      header={(
        <View className="flex-row items-center gap-2">
          <ProgressRing value={total ? done / total : 0} size={16} strokeWidth={2.5} />
          <Text size="sm" className="font-medium">{`${t('plan.title')} · ${done}/${total}`}</Text>
        </View>
      )}
    >
      <View className="gap-2 pb-3" accessibilityLabel={t('plan.label')}>
        {plan.explanation ? <Text size="xs" className="text-muted">{plan.explanation}</Text> : null}
        {rows.map((row) => (
          <View key={row.key} className="flex-row items-start gap-2">
            <View className="mt-0.5 size-4 items-center justify-center"><StepMark state={row.state} /></View>
            <Text
              size="sm"
              className={`min-w-0 flex-1 ${row.state === 'done' ? 'text-muted line-through' : row.state === 'active' ? 'font-medium' : ''}`}
            >
              {row.text}
            </Text>
          </View>
        ))}
      </View>
    </Collapsible>
  );
}
