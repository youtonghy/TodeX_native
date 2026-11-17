import type { RuntimePlan, RuntimePlanStep } from '@todex/protocol/conversationRuntime';

export type PlanRow = { key: string; text: string; state: 'done' | 'active' | 'pending' };

const STATE: Record<RuntimePlanStep['status'], PlanRow['state']> = {
  completed: 'done', in_progress: 'active', pending: 'pending',
};

/** The rows and done count of the agent's plan (the desktop's ConversationPlanBar). */
export function planProgress(plan: RuntimePlan): { rows: PlanRow[]; done: number; total: number } {
  const rows = plan.steps.map((step, index) => ({ key: String(index), text: step.text, state: STATE[step.status] }));
  return { rows, done: rows.filter((row) => row.state === 'done').length, total: rows.length };
}
