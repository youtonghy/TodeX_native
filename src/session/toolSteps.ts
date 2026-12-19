import type { TimelineEntry } from '@todex/protocol/mobileParity';
import { isThinkingProgressEntry } from '@todex/protocol/mobileParity';
import { describeToolCall, summarizeToolActions, type ToolAction, type ToolCallKind } from '@todex/protocol/toolPresentation';
import type { SubagentRun } from '@todex/protocol/v2';
import { t, type MessageKey } from '../i18n';

// Ported from the desktop's ChatPanel (`toolCardPresentation`, `toolStepTitle`,
// `runningActionLabel`, `finishedGroupLabel`, `progressGroupLabel`): a step
// group reads as what it does ("Reading page.tsx", "Edited 2 files · Ran 1
// command") and each step as an action ("Read [page.tsx]", "Run pnpm test").

export type ToolStepState = 'running' | 'completed' | 'failed';

export interface ToolStep {
  /** Raw tool name from `describeToolCall` (used e.g. to match agent calls). */
  name: string;
  state: ToolStepState;
  /** The step's sentence; for reads and edits with files, only the verb. */
  title: string;
  /** Files shown as chips after the title. */
  chips: string[];
  /** Files beyond `chips`, shown as "+N". */
  moreChips: number;
  argsText: string;
  output?: string;
  errorText?: string;
}

/** Claude's plan-approval tool, which the desktop labels "Submit plan". */
const EXIT_PLAN_MODE_TOOL = 'ExitPlanMode';
/** File chips shown on one step before the rest fold into "+N". */
const MAX_STEP_CHIPS = 3;
/** Actions named in a finished run's title before the rest fold into "N more steps". */
const MAX_SUMMARY_ACTIONS = 3;
/** Older timelines title tool rows without a category; mobileParity names them in Chinese. */
const TOOL_ROW_TITLES = new Set(['工具调用', 'Tool call']);

const ACTION_STEP_KEYS: Partial<Record<ToolAction, MessageKey>> = {
  read: 'chat.actionStep.read',
  search: 'chat.actionStep.search',
  edit: 'chat.actionStep.edit',
  command: 'chat.actionStep.command',
  web: 'chat.actionStep.web',
};
const ACTION_RUNNING_KEYS: Record<ToolAction, MessageKey> = {
  read: 'chat.actionRunning.read',
  search: 'chat.actionRunning.search',
  edit: 'chat.actionRunning.edit',
  command: 'chat.actionRunning.command',
  web: 'chat.actionRunning.web',
  agent: 'chat.actionRunning.agent',
  other: 'chat.actionRunning.other',
};
/** The running phrase before a call's arguments arrive ("Running a command"). */
const ACTION_RUNNING_ANY_KEYS: Partial<Record<ToolAction, MessageKey>> = {
  read: 'chat.actionRunningAny.read',
  search: 'chat.actionRunningAny.search',
  edit: 'chat.actionRunningAny.edit',
  command: 'chat.actionRunningAny.command',
  web: 'chat.actionRunningAny.web',
};
const ACTION_DONE_KEYS: Record<ToolAction, MessageKey> = {
  read: 'chat.actionDone.read',
  search: 'chat.actionDone.search',
  edit: 'chat.actionDone.edit',
  command: 'chat.actionDone.command',
  web: 'chat.actionDone.web',
  agent: 'chat.actionDone.agent',
  other: 'chat.actionDone.other',
};
const KIND_KEYS: Record<ToolCallKind, MessageKey> = {
  command: 'chat.toolCommand',
  fileChange: 'chat.toolFileChange',
  webSearch: 'chat.toolWebSearch',
  tool: 'chat.toolCall',
};

/** The desktop's `isChatToolEntry`. */
export function isToolEntry(entry: TimelineEntry): boolean {
  return entry.category ? entry.category === 'tool' : entry.kind === 'system' && TOOL_ROW_TITLES.has(entry.title);
}

export function fileName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

interface ToolCall {
  name: string;
  state: ToolStepState;
  label: string;
  summary: string;
  action: ToolAction;
  targets: string[];
  argsText: string;
  output?: string;
  errorText?: string;
}

/**
 * `active`: the call belongs to the group still running, so an unfinished call
 * is running. `background`: it launched a background task the agent still
 * waits on, so it reads as running whatever its own status says.
 */
function readToolCall(entry: TimelineEntry, active: boolean, background = false): ToolCall {
  const tool = describeToolCall(entry.subtitle);
  const state: ToolStepState = tool.status === 'failed' ? 'failed'
    : background ? 'running'
      : tool.status === 'completed' || entry.phase === 'completed' || !active ? 'completed'
        : 'running';
  // A failed call without its own error text surfaces its output as the error.
  const outputIsError = state === 'failed' && !tool.errorText;
  return {
    name: tool.name,
    state,
    label: tool.name === EXIT_PLAN_MODE_TOOL ? t('chat.toolSubmitPlan') : tool.name || t(KIND_KEYS[tool.kind]),
    summary: tool.summary,
    action: tool.action,
    targets: tool.targets,
    argsText: tool.argsText,
    output: outputIsError ? undefined : tool.outputText,
    errorText: state === 'failed' ? (tool.errorText ?? tool.outputText) : undefined,
  };
}

/** One tool row of a group, phrased as what it does. */
export function toolStep(entry: TimelineEntry, active: boolean, background = false): ToolStep {
  const call = readToolCall(entry, active, background);
  const verb = ACTION_STEP_KEYS[call.action];
  let title = call.summary ? `${call.label} · ${call.summary}` : call.label;
  let chips: string[] = [];
  if (verb && (call.action === 'read' || call.action === 'edit')) {
    if (call.targets.length) {
      title = t(verb);
      chips = call.targets.map(fileName);
    }
  } else if (verb && call.summary) {
    title = `${t(verb)} ${call.summary}`;
  }
  return {
    name: call.name,
    state: call.state,
    title,
    chips: chips.slice(0, MAX_STEP_CHIPS),
    moreChips: Math.max(0, chips.length - MAX_STEP_CHIPS),
    argsText: call.argsText,
    output: call.output,
    errorText: call.errorText,
  };
}

/**
 * Whether `entry` is the tool call that launched one of the awaited background
 * tasks (`toolUseIds`: a call's block id, or the suffix of its row id), the
 * desktop's `launchesBackgroundTask`.
 */
export function launchesBackgroundTask(entry: Pick<TimelineEntry, 'id' | 'blockId'>, toolUseIds: readonly string[]): boolean {
  return toolUseIds.some((id) => entry.blockId === id || entry.id.endsWith(`-${id}`));
}

const SECOND = 1_000;

/** `12s`, `3m 05s`, `1h 02m` (the desktop's `formatElapsed`). */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / SECOND));
  const pad = (value: number) => String(value).padStart(2, '0');
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${pad(seconds % 60)}s`;
  return `${Math.floor(minutes / 60)}h ${pad(minutes % 60)}m`;
}

/** A reasoning row's label: only the step still streaming is thinking. */
export function thinkingStepTitle(streaming: boolean): string {
  return t(streaming ? 'progress.thinking' : 'progress.thought');
}

/** The running call, phrased for the group's header; undefined when there is nothing specific to say. */
function runningActionLabel(call: ToolCall): string | undefined {
  if (call.action === 'agent') return t(ACTION_RUNNING_KEYS.agent);
  const target = call.targets[0] ? fileName(call.targets[0])
    : call.action === 'other' ? call.label : call.summary;
  if (target) return t(ACTION_RUNNING_KEYS[call.action], { target });
  const generic = ACTION_RUNNING_ANY_KEYS[call.action];
  return generic ? t(generic) : undefined;
}

/**
 * A folded trace's steps as listed when it opens (the desktop's
 * `foldSubagentSteps`): the main agent's steps in order, and each subagent's
 * steps gathered into one item where its first step appeared.
 */
export type ChatProcessStep =
  | { type: 'step'; entry: TimelineEntry }
  | { type: 'subagent'; subagentId: string; entries: TimelineEntry[] };

export function foldSubagentSteps(entries: readonly TimelineEntry[]): ChatProcessStep[] {
  const steps: ChatProcessStep[] = [];
  const runs = new Map<string, TimelineEntry[]>();
  for (const entry of entries) {
    const id = entry.subagentId;
    if (!id) {
      steps.push({ type: 'step', entry });
      continue;
    }
    const run = runs.get(id);
    if (run) {
      run.push(entry);
    } else {
      const started = [entry];
      runs.set(id, started);
      steps.push({ type: 'subagent', subagentId: id, entries: started });
    }
  }
  return steps;
}

/**
 * The status of a folded subagent row (the desktop's `subagentStepState`):
 * its run's when the runtime knows it, otherwise whether one of its calls still runs.
 */
export function subagentStepState(
  run: Pick<SubagentRun, 'status'> | undefined,
  entries: readonly TimelineEntry[],
  active: boolean,
): ToolStepState {
  if (run?.status === 'failed') return 'failed';
  if (run?.status === 'running') return 'running';
  if (run && run.status !== 'queued') return 'completed';
  return entries.some((entry) => isToolEntry(entry) && !entry.detailStub && readToolCall(entry, active).state === 'running')
    ? 'running'
    : 'completed';
}

/** The run's display name (the desktop's `subagentRunName`); runtime falls back to "Subagent" when it has none. */
export function subagentRunName(run: Pick<SubagentRun, 'title' | 'agentKind'> | undefined): string {
  const title = run?.title?.trim();
  if (title && title !== 'Subagent') return title;
  return run?.agentKind?.trim() || '';
}

/** A finished run, tallied by what it did; subagents' own steps count once per subagent, not as the main agent's work. */
function finishedGroupLabel(entries: readonly TimelineEntry[]): string {
  const calls: ToolCall[] = [];
  const subagents = new Set<string>();
  for (const entry of entries) {
    if (entry.subagentId) {
      subagents.add(entry.subagentId);
      continue;
    }
    if (!isToolEntry(entry)) continue;
    if (entry.detailStub) return t('chat.workProcess');
    calls.push(readToolCall(entry, false));
  }
  const actions = summarizeToolActions(calls);
  // The calls that started the subagents usually count them already.
  const agents = actions.find(({ action }) => action === 'agent');
  if (subagents.size > (agents?.count ?? 0)) {
    if (agents) {
      agents.count = subagents.size;
    } else {
      const other = actions.findIndex(({ action }) => action === 'other');
      actions.splice(other === -1 ? actions.length : other, 0, { action: 'agent', count: subagents.size });
    }
  }
  if (!actions.length) return t('chat.workProcess');
  const parts = actions.slice(0, MAX_SUMMARY_ACTIONS).map(({ action, count }) => t(ACTION_DONE_KEYS[action], { count }));
  const rest = actions.slice(MAX_SUMMARY_ACTIONS).reduce((sum, { count }) => sum + count, 0);
  if (rest) parts.push(t('chat.actionDoneMore', { count: rest }));
  return parts.join(' · ');
}

/** A step group's header. */
export function groupLabel(entries: readonly TimelineEntry[], active: boolean, awaitingApproval: boolean): string {
  if (awaitingApproval) return t('chat.pendingApproval');
  if (!active) return finishedGroupLabel(entries);
  const latest = entries[entries.length - 1];
  // A subagent's step is not what the main agent is doing.
  if (latest?.subagentId) return t(ACTION_RUNNING_KEYS.agent);
  if (latest && isThinkingProgressEntry(latest)) return t('chat.thinking');
  if (latest && isToolEntry(latest) && !latest.detailStub) {
    return runningActionLabel(readToolCall(latest, true)) ?? t('chat.executing');
  }
  if (latest?.category === 'tool' || latest?.category === 'approval') return t('chat.executing');
  return t('chat.working');
}
