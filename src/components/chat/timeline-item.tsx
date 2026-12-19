import { agentCallForTool, isActiveAgentCallStatus, type AgentCallSession } from '@todex/protocol/agentCalling';
import type { BackgroundTask } from '@todex/protocol/conversationRuntime';
import type { MarkdownBlock } from '@todex/protocol/markdown';
import { isThinkingProgressEntry, type TimelineEntry } from '@todex/protocol/mobileParity';
import type { ProviderKind, SubagentRun } from '@todex/protocol/v2';
import * as Clipboard from 'expo-clipboard';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, Text as NativeText, View } from 'react-native';
import { useLocale, useT } from '../../i18n';
import { formatUsageTokens } from '../format';
import { modelCatalog } from '../../session';
import { providerNoticeText, providerTriggerText } from '../../session/chatItems';
import { customAgentLabel, parseComposerText } from '../../session/composerTokens';
import { useStore } from '../../session/store';
import { foldSubagentSteps, formatElapsed, groupLabel, isToolEntry, subagentRunName, subagentStepState, thinkingStepTitle, toolStep, type ToolStepState } from '../../session/toolSteps';
import { useLinkStatus } from '../../session/useLinks';
import { Icon, iconSource } from '../icon';
import { Markdown, MarkdownBlocks } from './markdown';
import { QuoteButton, SelectableMessage } from './quote-sheet';
import { SentAttachmentList } from './sent-attachments';
import { Dialog } from '../dialog';
import { Button } from '@todex/beui/beui/components/button';
import { Spinner } from '../spinner';
import { Text } from '../text';
import { useNow } from '../use-now';

export { providerNoticeText, providerTriggerText };

/**
 * A long reply's blocks, parsed once when the rows are built: all of them, or
 * (a reply split into several rows) this row's run. `open`: its last block is
 * a code fence still being written. `continued`: a run after the reply's
 * first, drawn flush against the one above it.
 */
export type ReplyPart = { blocks: readonly MarkdownBlock[]; open: boolean; continued: boolean };

/** A turn's token usage, summed over its records (the desktop's `TurnUsageSummary`). */
export type TurnUsage = { input: number; output: number; cacheRead: number; cacheWrite: number; total: number; models: readonly string[] };

export type ChatItem =
  // `retry`: the newest failure since the last message, which can send that message again.
  // `newestReply`: the conversation's latest reply, where a fork keeps the whole history.
  // `part`: a long reply's parsed blocks; of a split reply, only the last row has `lastOfTurn` (its copy and fork).
  // `usage`: a turn's last reply carries the turn's token usage, when any was recorded.
  | { type: 'entry'; id: string; entry: TimelineEntry; lastOfTurn: boolean; retry?: boolean; newestReply?: boolean; part?: ReplyPart; usage?: TurnUsage }
  // `background`: ids of the group's tool rows that launched a background task the agent still waits on.
  | { type: 'executionGroup'; id: string; entries: TimelineEntry[]; active: boolean; awaitingApproval: boolean; background: readonly string[] }
  // The tasks the agent waits on after (or during) its turn, with the tool call that launched each, by its tool id.
  | { type: 'backgroundTasks'; id: string; tasks: readonly BackgroundTask[]; launchers: Readonly<Record<string, TimelineEntry>>; running: boolean }
  | { type: 'loadEarlier'; id: string }
  | { type: 'replying'; id: string };

function Bubble({ entry, backendId }: { entry: TimelineEntry; backendId?: string }) {
  const text = entry.subtitle || entry.title;
  const segments = useMemo(() => parseComposerText(text), [text]);
  const hasTokens = segments.some((segment) => typeof segment !== 'string');
  const resolveModelName = useCallback(
    (agent: string, model: string) => (
      backendId
        ? modelCatalog.models(backendId, agent).find((item) => item.id === model)?.displayName || model
        : model
    ),
    [backendId],
  );
  return (
    <View className="gap-2">
      <SelectableMessage text={text} messageId={entry.id} className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-surface px-4 py-2.5">
        {hasTokens ? (
          <Text className="text-foreground">
            {segments.map((segment, index) => {
              if (typeof segment === 'string') return segment;
              const label = segment.type === 'reference' && segment.data.referenceType === 'agent'
                ? (customAgentLabel(segment.value, resolveModelName) ?? segment.label)
                : segment.label;
              const accent = segment.data.tone === 'accent';
              return (
                <NativeText
                  key={`${index}-${segment.value}`}
                  className={accent
                    ? 'rounded bg-primary/15 font-medium text-primary'
                    : 'rounded bg-background/80 font-medium text-foreground'}
                >
                  {` ${label} `}
                </NativeText>
              );
            })}
          </Text>
        ) : (
          <Text className="text-foreground">{text}</Text>
        )}
      </SelectableMessage>
      {backendId && entry.conversationId ? <SentAttachmentList backendId={backendId} conversationId={entry.conversationId} entryId={entry.id} /> : null}
    </View>
  );
}

/**
 * Which forks the conversation allows (the desktop's `AgentMessageActions`):
 * `all` from any reply (`forkAt`), `latest` only from its newest one (`fork`);
 * none for private and read-only conversations or agents without either.
 */
export type ForkScope = 'all' | 'latest' | 'none';

/** Forks the conversation, through `throughTurnId` when given. */
export type ForkHandler = (throughTurnId?: string) => void;

/** Opens the rollback dialog for a reply's turn checkpoint; `latest`: the conversation's newest reply. */
export type RollbackHandler = (turnId: string, latest: boolean) => void;

/**
 * A turn's usage under its reply (the desktop's `TurnUsageSummary`, shown
 * there in the reply stats button's tooltip): models, tokens in and out,
 * cache read and write, and the total.
 */
function TurnUsageSummary({ usage }: { usage?: TurnUsage }) {
  const t = useT();
  const locale = useLocale();
  const listSeparator = locale === 'zh-CN' || locale === 'ja' ? '、' : ', ';
  return (
    <View className="gap-0.5 rounded-lg bg-surface px-3 py-2">
      <Text size="xs" className="font-medium">{t('runStatus.turnStats')}</Text>
      {usage ? (
        <>
          {usage.models.length ? <Text size="xs" className="text-muted" selectable>{t('runStatus.models', { models: usage.models.join(listSeparator) })}</Text> : null}
          <Text size="xs" style={{ fontVariant: ['tabular-nums'] }}>{t('runStatus.inOut', { input: formatUsageTokens(usage.input, locale), output: formatUsageTokens(usage.output, locale) })}</Text>
          <Text size="xs" style={{ fontVariant: ['tabular-nums'] }}>{t('runStatus.cache', { read: formatUsageTokens(usage.cacheRead, locale), write: formatUsageTokens(usage.cacheWrite, locale) })}</Text>
          <Text size="xs" style={{ fontVariant: ['tabular-nums'] }}>{t('runStatus.total', { total: formatUsageTokens(usage.total, locale) })}</Text>
        </>
      ) : <Text size="xs" className="text-muted">{t('runStatus.noUsage')}</Text>}
    </View>
  );
}

function Reply({ entry, part, usage, lastOfTurn, newestReply, forkScope, onFork, checkpointed, onRollback }: {
  entry: TimelineEntry;
  part?: ReplyPart;
  usage?: TurnUsage;
  lastOfTurn: boolean;
  newestReply: boolean;
  forkScope: ForkScope;
  onFork?: ForkHandler;
  checkpointed: boolean;
  onRollback?: RollbackHandler;
}) {
  const t = useT();
  const locale = useLocale();
  const [confirming, setConfirming] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const text = entry.subtitle || entry.title;
  // Under an earlier reply the fork keeps the history through that reply's turn.
  const canFork = newestReply ? forkScope !== 'none' : forkScope === 'all' && Boolean(entry.turnId);
  const fork = () => {
    if (newestReply) onFork?.();
    else setConfirming(true);
  };
  return (
    // The list's rows are further apart than a reply's blocks: a continued run takes that back.
    <View className={part?.continued ? '-mt-2 gap-1' : 'gap-1'}>
      <SelectableMessage text={text} messageId={entry.id}>
        {part ? <MarkdownBlocks blocks={part.blocks} open={part.open} /> : <Markdown text={text} />}
      </SelectableMessage>
      {lastOfTurn ? (
        <View className="flex-row items-center">
          <Button size="icon" variant="ghost" accessibilityLabel={t('chat.copyReply')} onPress={() => { void Clipboard.setStringAsync(text); }} icon={iconSource('copy-outline')} />
          <QuoteButton text={text} messageId={entry.id} />
          {forkScope !== 'none' && onFork ? (
            <Button
              size="icon"
              variant="ghost"
              accessibilityLabel={newestReply ? t('chat.forkConversation') : t('chat.forkThrough')}
              accessibilityHint={canFork ? undefined : t('chat.forkThroughUnsupported')}
              disabled={!canFork}
              onPress={fork}
              icon={iconSource('git-branch-outline')}
            />
          ) : null}
          {checkpointed && entry.turnId && onRollback ? (
            // The turn has a workspace checkpoint (the desktop's "Roll back to here").
            <Button size="icon" variant="ghost" accessibilityLabel={t('chat.rollbackHere')} onPress={() => onRollback(entry.turnId ?? '', newestReply)} icon={iconSource('return-up-back-outline')} />
          ) : null}
          {entry.turnId ? (
            // The turn's tokens at a glance; tapping opens the whole summary (the desktop's reply stats).
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('chat.replyStats')}
              accessibilityState={{ expanded: showStats }}
              onPress={() => setShowStats((value) => !value)}
              hitSlop={6}
              className="h-9 flex-row items-center gap-1.5 rounded-md px-2 active:bg-surface"
            >
              <Icon name="stats-chart-outline" size={16} className="text-muted" />
              {usage ? (
                <Text size="xs" className="text-muted" style={{ fontVariant: ['tabular-nums'] }}>
                  {t('chat.tokensInOut', { input: formatUsageTokens(usage.input, locale), output: formatUsageTokens(usage.output, locale) })}
                </Text>
              ) : null}
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {lastOfTurn && showStats ? <TurnUsageSummary usage={usage} /> : null}
      {confirming ? (
        <Dialog
          isOpen
          onClose={() => setConfirming(false)}
          title={t('chat.forkConfirmTitle')}
          description={t('chat.forkConfirmBody')}
          actions={(
            <>
              <Button variant="ghost" size="sm" onPress={() => setConfirming(false)}>{t('common.cancel')}</Button>
              <Button size="sm" onPress={() => {
                setConfirming(false);
                onFork?.(entry.turnId);
              }}>{t('chat.forkConfirm')}</Button>
            </>
          )}
        />
      ) : null}
    </View>
  );
}

function ProviderSystemLine({ entry, backendId, provider }: { entry: TimelineEntry; backendId?: string; provider?: ProviderKind }) {
  const t = useT();
  const link = useLinkStatus(backendId ?? '');
  useStore(modelCatalog.live);
  const agentName = (backendId && provider ? link.providers.find((item) => item.id === provider)?.displayName : undefined) || 'Claude Code';
  const resolveModelName = (modelId: string) => {
    if (!backendId || !provider) return modelId;
    return modelCatalog.models(backendId, provider).find((model) => model.id === modelId)?.displayName || modelId;
  };
  const notice = providerTriggerText(entry, t, agentName) ?? providerNoticeText(entry, t, { agentName, resolveModelName });
  if (!notice) return null;
  return (
    <View className="px-1">
      <Text size="sm" className="text-center text-muted" selectable>{notice}</Text>
    </View>
  );
}

function SystemLine({ entry, backendId, provider, onRetry }: { entry: TimelineEntry; backendId?: string; provider?: ProviderKind; onRetry?: () => void }) {
  const t = useT();
  if (entry.detailLocked) {
    return (
      <View className="flex-row items-center gap-2">
        <Icon name={entry.detailCorrupt ? 'warning-outline' : 'lock-closed-outline'} size={14} className="text-muted" />
        {/* Content that failed its integrity check says so instead (the desktop's `detailCorrupt` row). */}
        <Text size="sm" className="flex-1 text-muted">{t(entry.detailCorrupt ? 'chat.historyCorrupt' : 'chat.lockedRow')}</Text>
      </View>
    );
  }
  if (entry.providerTrigger || entry.agentCallNotice || entry.providerNotice) {
    return <ProviderSystemLine entry={entry} backendId={backendId} provider={provider} />;
  }
  if (entry.checkpointRestore) {
    // The quiet "rolled back" line (the desktop's `checkpointRestore` row).
    const { mode, changedFiles, inFork } = entry.checkpointRestore;
    return (
      <Text size="sm" className="px-1 text-center text-muted">
        {t(inFork ? 'chat.rollbackNotice.inFork' : mode === 'fork' ? 'chat.rollbackNotice.fork' : 'chat.rollbackNotice.filesOnly', { count: changedFiles })}
      </Text>
    );
  }
  const error = entry.category === 'error';
  return (
    <View className={error ? 'gap-2 rounded-lg bg-destructive/10 px-3 py-2' : 'gap-2 px-1'}>
      <Text size="sm" className={error ? 'text-destructive' : 'text-muted'} selectable>
        {[entry.title, entry.subtitle].filter(Boolean).join(' · ')}
      </Text>
      {onRetry ? <Button size="sm" variant="secondary" className="self-start" startIcon={iconSource('refresh')} onPress={onRetry}>{t('chat.retry')}</Button> : null}
    </View>
  );
}

/** A plan the agent handed in for approval (Claude `ExitPlanMode`, a plan
 * review): its own row, readable above the approval card and after it is
 * answered (the desktop's `PlanReviewCard`). */
function PlanCard({ plan, messageId }: { plan: string; messageId: string }) {
  const t = useT();
  return (
    <View className="gap-2 rounded-xl border border-border px-3 py-2.5" accessibilityLabel={t('chat.planReview')}>
      <View className="flex-row items-center gap-1.5">
        <Icon name="document-text-outline" size={14} className="text-muted" />
        <Text size="sm" className="font-medium text-muted">{t('chat.planReview')}</Text>
      </View>
      <SelectableMessage text={plan} messageId={messageId}><Markdown text={plan} /></SelectableMessage>
    </View>
  );
}

const STEP_MARK = 'size-4 items-center justify-center';

function StepMark({ state }: { state: ToolStepState }) {
  if (state === 'running') return <View className={STEP_MARK}><Spinner size={12} colorClassName="text-primary" /></View>;
  if (state === 'failed') return <View className={STEP_MARK}><Icon name="close-circle" size={14} className="text-destructive" /></View>;
  return <View className={STEP_MARK}><Icon name="checkmark-circle" size={14} className="text-muted" /></View>;
}

/** A file a step reads or edits, by name (the desktop's BoardUI task-list chip); the full path is in the step's arguments. */
function FileChip({ name }: { name: string }) {
  return (
    <View className="max-w-40 rounded-md bg-surface px-1.5 py-0.5">
      <Text size="xs" className="font-mono" numberOfLines={1} ellipsizeMode="middle">{name}</Text>
    </View>
  );
}

function StepDetail({ text, error }: { text: string; error?: boolean }) {
  return (
    <View className={`rounded-md px-2 py-1.5 ${error ? 'bg-destructive/10' : 'bg-surface'}`}>
      <Text size="xs" className={`font-mono ${error ? 'text-destructive' : 'text-muted'}`} selectable>{text}</Text>
    </View>
  );
}

function ElapsedRange({ startedAt, endedAt, running }: { startedAt: number | undefined; endedAt: number | undefined; running: boolean }) {
  const now = useNow(running, 1_000);
  if (!startedAt || !Number.isFinite(startedAt)) return null;
  const end = running ? now : endedAt;
  if (!end || !Number.isFinite(end)) return null;
  return <Text size="xs" className="text-muted" style={{ fontVariant: ['tabular-nums'] }}>{formatElapsed(end - startedAt)}</Text>;
}

/**
 * A tool call's elapsed time from the daemon's event times (`firstAt` / `at`):
 * live while it runs, then up to its last event (the desktop's `ToolElapsed`).
 */
function Elapsed({ entry, running }: { entry: TimelineEntry; running: boolean }) {
  return <ElapsedRange startedAt={entry.firstAt} endedAt={entry.at} running={running} />;
}

/** A tool call as an action ("Read [page.tsx]", "Run pnpm test") that opens to its arguments, output and error (the desktop's ToolCallCard). */
const ToolStepRow = memo(function ToolStepRow({ entry, active, background = false, agentCalls, onStopAgentCall }: {
  entry: TimelineEntry;
  active: boolean;
  background?: boolean;
  agentCalls?: readonly AgentCallSession[];
  onStopAgentCall?: (childConversationId: string, childTurnId: string) => Promise<void>;
}) {
  const t = useT();
  useLocale();
  const [open, setOpen] = useState(false);
  const [stoppingTurn, setStoppingTurn] = useState('');
  const step = toolStep(entry, active, background);
  const details = [step.argsText, step.output].filter((text): text is string => Boolean(text));
  const expandable = details.length > 0 || Boolean(step.errorText);
  const callMatch = useMemo(
    () => (agentCalls?.length ? agentCallForTool(step.name, step.argsText, agentCalls) : null),
    [agentCalls, step.argsText, step.name],
  );
  const stoppableTurn = callMatch && isActiveAgentCallStatus(callMatch.turn.status) && onStopAgentCall ? callMatch.turn.childTurnId : '';
  const stoppedByUser = callMatch?.turn.status === 'cancelled' && callMatch.turn.stoppedBy === 'user';
  return (
    <View className="gap-1.5">
      <View className="flex-row items-center gap-1">
        <Pressable
          accessibilityRole="button"
          accessibilityState={expandable ? { expanded: open } : undefined}
          disabled={!expandable}
          onPress={() => setOpen((value) => !value)}
          className="min-w-0 flex-1 flex-row items-center gap-2"
        >
          <StepMark state={step.state} />
          <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1">
            <Text size="xs" className={`font-medium ${step.chips.length ? '' : 'min-w-0 flex-1'}`} numberOfLines={1}>{step.title}</Text>
            {step.chips.map((name, index) => <FileChip key={`${index}:${name}`} name={name} />)}
            {step.moreChips ? <Text size="xs" className="text-muted">{`+${step.moreChips}`}</Text> : null}
          </View>
          {stoppedByUser ? <Text size="xs" className="text-muted">{t('agentCalls.stoppedByUser')}</Text> : null}
          <Elapsed entry={entry} running={step.state === 'running'} />
          {expandable ? <Icon name={open ? 'chevron-up' : 'chevron-down'} size={12} className="text-muted" /> : null}
        </Pressable>
        {stoppableTurn && callMatch ? (
          <Button
            size="icon"
            variant="ghost"
            accessibilityLabel={t('agentCalls.stop')}
            disabled={stoppingTurn === stoppableTurn}
            icon={iconSource('stop-circle-outline')}
            onPress={() => {
              setStoppingTurn(stoppableTurn);
              void onStopAgentCall?.(callMatch.call.childConversationId, stoppableTurn).catch(() => setStoppingTurn(''));
            }}
          />
        ) : null}
      </View>
      {open ? (
        <View className="gap-1.5 pl-6">
          {details.map((text, index) => <StepDetail key={index} text={text} />)}
          {step.errorText ? <StepDetail text={step.errorText} error /> : null}
        </View>
      ) : null}
    </View>
  );
});

/** Reasoning and approval rows of a group. The timeline titles them in Chinese (`mobileParity`). */
function OtherStepRow({ entry, streaming }: { entry: TimelineEntry; streaming: boolean }) {
  const t = useT();
  const title = isThinkingProgressEntry(entry) ? thinkingStepTitle(streaming)
    : entry.requestId !== undefined ? t('chat.permissionApproval') : entry.title;
  return (
    <View className="gap-0.5">
      <Text size="xs" className="font-medium">{title}</Text>
      {entry.subtitle ? <Text size="xs" className="text-muted" selectable>{entry.subtitle}</Text> : null}
    </View>
  );
}

const pad = (value: number) => String(value).padStart(2, '0');

function backgroundTaskKind(taskType: string | undefined, t: ReturnType<typeof useT>): string {
  if (taskType === 'local_bash') return t('chat.backgroundTaskShell');
  if (taskType?.includes('remote')) return t('chat.backgroundTaskRemoteAgent');
  if (taskType?.includes('agent')) return t('chat.backgroundTaskAgent');
  return '';
}

/**
 * The trailing "waiting for background tasks" row (the desktop's
 * `BackgroundTasksStatus`): it opens to each task, what kind it is, when it
 * started and the tool call that launched it; once the turn ended it can
 * stop them (`conversation.backgroundTasks.stop`).
 */
function BackgroundTasks({ tasks, launchers, onStop }: {
  tasks: readonly BackgroundTask[];
  launchers: Readonly<Record<string, TimelineEntry>>;
  onStop?: () => Promise<boolean>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  return (
    <View className="gap-2 rounded-xl border border-border px-3 py-2">
      <View className="flex-row items-center gap-2">
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((value) => !value)} className="min-w-0 flex-1 flex-row items-center gap-2">
          <Spinner size="small" />
          <Text size="sm" className="flex-1 font-medium" numberOfLines={1}>{t('chat.waitingBackground', { count: tasks.length })}</Text>
          <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} className="text-muted" />
        </Pressable>
        {onStop ? (
          <Button
            size="icon"
            variant="ghost"
            accessibilityLabel={t('chat.stopBackground')}
            disabled={stopping}
            icon={iconSource('stop-circle-outline')}
            onPress={() => {
              setStopping(true);
              void onStop().finally(() => setStopping(false));
            }}
          />
        ) : null}
      </View>
      {open ? tasks.map((task) => {
        const launcher = task.toolUseId ? launchers[task.toolUseId] : undefined;
        const started = task.startedAt ? new Date(task.startedAt) : null;
        const meta = [
          backgroundTaskKind(task.taskType, t),
          started && !Number.isNaN(started.getTime()) ? t('chat.backgroundTaskStartedAt', { time: `${pad(started.getHours())}:${pad(started.getMinutes())}` }) : '',
        ].filter(Boolean).join(' · ');
        return (
          <View key={task.taskId} className="gap-1 pl-6">
            <Text size="sm" className="text-muted" selectable>{task.description || (launcher ? toolStep(launcher, true, true).title : task.taskId)}</Text>
            {meta ? <Text size="xs" className="text-muted">{meta}</Text> : null}
            {launcher ? <ToolStepRow entry={launcher} active background /> : null}
          </View>
        );
      }) : null}
    </View>
  );
}

/** Folded rows' journal ranges [firstSequence, sequence]: history opens at summary detail, so their content loads on expand. */
export type HydrateRanges = (ranges: readonly (readonly [number, number])[]) => Promise<boolean>;

/** One subagent's steps folded into an expandable row (the desktop's ChatPanel subagent row). */
const SubagentStepRow = memo(function SubagentStepRow({
  subagentId,
  entries,
  run,
  active,
  lastEntry,
  background,
  agentCalls,
  onStopAgentCall,
}: {
  subagentId: string;
  entries: readonly TimelineEntry[];
  run: SubagentRun | undefined;
  active: boolean;
  lastEntry: TimelineEntry | undefined;
  background: readonly string[];
  agentCalls?: readonly AgentCallSession[];
  onStopAgentCall?: (childConversationId: string, childTurnId: string) => Promise<void>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const name = subagentRunName(run);
  const count = entries.filter(isToolEntry).length;
  const state = subagentStepState(run, entries, active);
  const title = name
    ? t('chat.subagentStep.named', { name, count })
    : t('chat.subagentStep.unnamed', { count });
  const first = entries[0];
  const latest = entries[entries.length - 1];
  return (
    <View key={`subagent-${subagentId}`} className="gap-1.5">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        className="flex-row items-center gap-2"
      >
        <StepMark state={state} />
        <Icon name="hardware-chip-outline" size={14} className="text-muted" />
        <Text size="xs" className="min-w-0 flex-1 font-medium" numberOfLines={1}>{title}</Text>
        <ElapsedRange
          startedAt={first?.firstAt ?? first?.at}
          endedAt={latest?.at}
          running={state === 'running'}
        />
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={12} className="text-muted" />
      </Pressable>
      {open ? (
        <View className="gap-2 border-l border-border pl-4">
          {entries.map((entry) => (isToolEntry(entry)
            ? <ToolStepRow key={entry.id} entry={entry} active={active} background={background.includes(entry.id)} agentCalls={agentCalls} onStopAgentCall={onStopAgentCall} />
            : <OtherStepRow key={entry.id} entry={entry} streaming={active && entry === lastEntry} />))}
        </View>
      ) : null}
    </View>
  );
});

/** Folded steps of a turn: thinking, tool calls, approvals, titled by what they do. */
function ExecutionGroup({ entries, active, awaitingApproval, background, onHydrate, agentCalls, subagentRuns, onStopAgentCall }: {
  entries: TimelineEntry[];
  active: boolean;
  awaitingApproval: boolean;
  background: readonly string[];
  onHydrate: HydrateRanges;
  agentCalls?: readonly AgentCallSession[];
  subagentRuns?: readonly SubagentRun[];
  onStopAgentCall?: (childConversationId: string, childTurnId: string) => Promise<void>;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const title = useMemo(() => groupLabel(entries, active, awaitingApproval), [entries, active, awaitingApproval]);
  // A folded group hides its steps; its header carries the running tool's elapsed time instead.
  const last = entries[entries.length - 1];
  const foldedRunning = useMemo(
    () => (!open && active && last !== undefined && isToolEntry(last) && toolStep(last, true).state === 'running' ? last : undefined),
    [open, active, last],
  );
  // The desktop's `requestDetails`: an open group with summary stubs fetches
  // everything they were built from, once at a time; a failure offers a retry.
  const [load, setLoad] = useState<'idle' | 'loading' | 'error'>('idle');
  const inflight = useRef(false);
  const stubbed = entries.some((entry) => entry.detailStub && (entry.sequence ?? 0) > 0);
  const fetchDetails = () => {
    if (inflight.current) return;
    const ranges = entries
      .filter((entry) => entry.detailStub && (entry.sequence ?? 0) > 0)
      .map((entry): [number, number] => [entry.firstSequence ?? entry.sequence ?? 0, entry.sequence ?? 0]);
    if (!ranges.length) return;
    inflight.current = true;
    setLoad('loading');
    void onHydrate(ranges)
      .then((merged) => setLoad(merged ? 'idle' : 'error'))
      .catch(() => setLoad('error'))
      .finally(() => { inflight.current = false; });
  };
  const fetchRef = useRef(fetchDetails);
  useEffect(() => { fetchRef.current = fetchDetails; });
  useEffect(() => {
    if (open && stubbed && load === 'idle') fetchRef.current();
  }, [open, stubbed, load]);
  return (
    <View className="rounded-xl border border-border px-3 py-2">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((value) => !value)} className="flex-row items-center gap-2">
        {awaitingApproval ? <Icon name="hand-left-outline" size={14} className="text-warning" />
          : active ? <Spinner size="small" /> : <Icon name="list-outline" size={14} className="text-muted" />}
        <Text size="sm" className={`flex-1 font-medium ${awaitingApproval ? 'text-warning' : ''}`} numberOfLines={1}>{title}</Text>
        {foldedRunning ? <Elapsed entry={foldedRunning} running /> : null}
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} className="text-muted" />
      </Pressable>
      {open ? (
        <View className="mt-2 gap-2">
          {load === 'loading' ? (
            <View className="flex-row items-center gap-2">
              <Spinner size="small" />
              <Text size="xs" className="text-muted">{t('chat.processLoading')}</Text>
            </View>
          ) : load === 'error' ? (
            <Pressable accessibilityRole="button" onPress={fetchDetails}>
              <Text size="xs" className="text-destructive">{t('chat.processLoadFailed')}</Text>
            </Pressable>
          ) : null}
          {foldSubagentSteps(entries).map((step) => {
            if (step.type === 'step') {
              const { entry } = step;
              return isToolEntry(entry)
                ? <ToolStepRow key={entry.id} entry={entry} active={active} background={background.includes(entry.id)} agentCalls={agentCalls} onStopAgentCall={onStopAgentCall} />
                : <OtherStepRow key={entry.id} entry={entry} streaming={active && entry === last} />;
            }
            const run = subagentRuns?.find((candidate) => candidate.id === step.subagentId);
            return (
              <SubagentStepRow
                key={`subagent-${step.subagentId}`}
                subagentId={step.subagentId}
                entries={step.entries}
                run={run}
                active={active}
                lastEntry={last}
                background={background}
                agentCalls={agentCalls}
                onStopAgentCall={onStopAgentCall}
              />
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export const TimelineItem = memo(function TimelineItem({ item, backendId, provider, agentCalls, subagentRuns, onStopAgentCall, onLoadEarlier, loadingEarlier, onHydrate, onRetry, onStopBackground, forkScope = 'none', onFork, checkpointed = false, onRollback }: {
  item: ChatItem;
  forkScope?: ForkScope;
  onFork?: ForkHandler;
  /** The reply's turn has a workspace checkpoint it can be rolled back to. */
  checkpointed?: boolean;
  onRollback?: RollbackHandler;
  /** Stops the background tasks once the turn ended; absent where the agent cannot. */
  onStopBackground?: () => Promise<boolean>;
  /** Active/finished agent calls of this conversation so tool rows show stop / stopped-by-you. */
  agentCalls?: readonly AgentCallSession[];
  /** Subagent runs of this conversation so folded subagent rows show their name and state. */
  subagentRuns?: readonly SubagentRun[];
  onStopAgentCall?: (childConversationId: string, childTurnId: string) => Promise<void>;
  /** Sends the latest message again; absent where the agent cannot. */
  onRetry?: () => void;
  backendId?: string;
  provider?: ProviderKind;
  onLoadEarlier: () => void;
  loadingEarlier: boolean;
  onHydrate: HydrateRanges;
}) {
  const t = useT();
  if (item.type === 'loadEarlier') {
    return (
      <Button size="sm" variant="ghost" className="self-center" loading={loadingEarlier} onPress={onLoadEarlier}>{t('chat.loadEarlier')}</Button>
    );
  }
  if (item.type === 'replying') {
    return (
      <View className="flex-row items-center gap-2">
        <Spinner size="small" />
        <Text size="sm" className="text-muted">{t('chat.replying')}</Text>
      </View>
    );
  }
  if (item.type === 'executionGroup') {
    return <ExecutionGroup entries={item.entries} active={item.active} awaitingApproval={item.awaitingApproval} background={item.background} onHydrate={onHydrate} agentCalls={agentCalls} subagentRuns={subagentRuns} onStopAgentCall={onStopAgentCall} />;
  }
  if (item.type === 'backgroundTasks') return <BackgroundTasks tasks={item.tasks} launchers={item.launchers} onStop={item.running ? undefined : onStopBackground} />;
  const { entry } = item;
  if (entry.kind === 'outgoing') return <Bubble entry={entry} backendId={backendId} />;
  if (entry.kind === 'incoming' && !entry.detailLocked) {
    return <Reply entry={entry} part={item.part} usage={item.usage} lastOfTurn={item.lastOfTurn} newestReply={item.newestReply === true} forkScope={forkScope} onFork={onFork} checkpointed={checkpointed} onRollback={onRollback} />;
  }
  if (entry.plan !== undefined && !entry.detailLocked) return <PlanCard plan={entry.plan} messageId={entry.id} />;
  // The agent's narration between step runs reads like its reply (the desktop keeps it out of the folded trace).
  if (entry.category === 'assistant_progress' && !entry.detailLocked) {
    return entry.subtitle.trim() ? <SelectableMessage text={entry.subtitle} messageId={entry.id}><Markdown text={entry.subtitle} /></SelectableMessage> : null;
  }
  return <SystemLine entry={entry} backendId={backendId} provider={provider} onRetry={item.retry ? onRetry : undefined} />;
});
