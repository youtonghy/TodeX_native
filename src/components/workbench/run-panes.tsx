import { isActiveAgentCallStatus, type AgentCallSession, type AgentCallStatus } from '@todex/protocol/agentCalling';
import { providerDisplayName, type SubagentRun, type SubagentStatus } from '@todex/protocol/v2';
import * as Clipboard from 'expo-clipboard';
import { memo, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { FlatList, Pressable, Text as NativeText, View, type LayoutChangeEvent } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { Markdown } from '../chat/markdown';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { Tag, type TagTone } from '../tag';
import { formatMs, usageStats } from './format';
import { Text } from '../text';
import { Icon, iconSource } from '../icon';
import { useThemeColors } from '../use-theme-colors';
import { Button } from '@todex/beui/beui/components/button';
import { useNotify } from '../notify';
import { useOpenDetail } from '../layout/use-open-detail';
import { conversationActions } from '../../session';
import { useLinkStatus } from '../../session/useLinks';

// Run cards follow the desktop's SubagentsPanel, AgentCallsPanel and
// SshExecPane: collapsed by default, status and timing in the header.

const SUBAGENT_STATUS: Record<SubagentStatus, { key: MessageKey; color: TagTone }> = {
  queued: { key: 'aside.subagentQueued', color: 'default' },
  running: { key: 'aside.subagentRunning', color: 'accent' },
  completed: { key: 'aside.subagentCompleted', color: 'success' },
  failed: { key: 'aside.subagentFailed', color: 'danger' },
  cancelled: { key: 'aside.subagentCancelled', color: 'warning' },
};

const AGENT_CALL_STATUS: Record<AgentCallStatus, { key: MessageKey; color: TagTone }> = {
  running: { key: 'agentCalls.statusRunning', color: 'accent' },
  waiting_permission: { key: 'agentCalls.statusWaitingPermission', color: 'warning' },
  completed: { key: 'agentCalls.statusCompleted', color: 'success' },
  failed: { key: 'agentCalls.statusFailed', color: 'danger' },
  cancelled: { key: 'agentCalls.statusCancelled', color: 'default' },
  interrupted: { key: 'agentCalls.statusInterrupted', color: 'warning' },
};

function timeLabel(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function duration(startedAt?: string, finishedAt?: string): string {
  if (!startedAt || !finishedAt) return '';
  const ms = Date.parse(finishedAt) - Date.parse(startedAt);
  return !Number.isFinite(ms) || ms < 0 ? '' : ms < 1000 ? '<1s' : formatMs(ms);
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View className="gap-1 rounded-xl bg-surface px-3 py-2">
      <Text size="xs" className="text-muted">{label}</Text>
      {children}
    </View>
  );
}

function DetailRow({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  if (!value) return null;
  return (
    <View className="flex-row items-center justify-between gap-3 py-1">
      <Text size="xs" className="text-muted">{label}</Text>
      <Text size="xs" selectable numberOfLines={1} className="flex-1 text-right">{value}</Text>
      {children}
    </View>
  );
}

/** Copies a value, its icon turning to a check for a moment (the desktop's `CopyValue` pill). */
function CopyValue({ value, label }: { value: string; label: string }) {
  const notify = useNotify();
  const t = useT();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      size="sm"
      variant="secondary"
      startIcon={iconSource(copied ? 'checkmark' : 'copy-outline')}
      onPress={() => {
        Clipboard.setStringAsync(value).then(
          () => setCopied(true),
          () => notify({ status: 'danger', title: t('sshExec.copyFailed') }),
        );
      }}
    >
      {label}
    </Button>
  );
}

/** Collapsed height of a task or result block, in pt (the desktop's `max-h-60`). */
const COLLAPSED_HEIGHT = 240;

/**
 * Task or result text rendered as Markdown, folded to a fixed height until
 * "show more" (the desktop's `SubagentText`, without its source toggle).
 */
function SubagentText({ label, text }: { label: string; text: string }) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const onLayout = (event: LayoutChangeEvent) => setOverflows(event.nativeEvent.layout.height > COLLAPSED_HEIGHT + 1);
  const folded = overflows && !expanded;
  return (
    <Section label={label}>
      <View className="overflow-hidden" style={folded ? { maxHeight: COLLAPSED_HEIGHT } : undefined}>
        <View onLayout={onLayout}><Markdown text={text} /></View>
      </View>
      {overflows ? (
        <Button
          size="sm"
          variant="link"
          className="self-start px-0"
          accessibilityState={{ expanded }}
          endIcon={iconSource(expanded ? 'chevron-up' : 'chevron-down')}
          onPress={() => setExpanded((value) => !value)}
        >
          {t(expanded ? 'aside.subagentShowLess' : 'aside.subagentShowMore')}
        </Button>
      ) : null}
    </Section>
  );
}

function RunHeader({ title, meta, chip, footer }: { title: string; meta: string; chip: { label: string; color: TagTone }; footer?: string }) {
  return (
    <View className="flex-1 gap-1">
      <View className="flex-row items-center gap-2">
        <Text size="sm" numberOfLines={2} className="flex-1 text-left">{title}</Text>
        {meta ? <Text size="xs" className="text-muted">{meta}</Text> : null}
        <Tag tone={chip.color}>{chip.label}</Tag>
      </View>
      {footer ? <Text size="xs" numberOfLines={1} className="text-muted">{footer}</Text> : null}
    </View>
  );
}

/** Lazy-mounting subagent card: parses Markdown only once expanded so large run lists stay fast. */
const SubagentCard = memo(function SubagentCard({ run }: { run: SubagentRun }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const status = SUBAGENT_STATUS[run.status];
  // A failed run's result is its error, as on the chat's tool cards.
  const errorText = run.error || (run.status === 'failed' ? run.result ?? '' : '');
  const resultText = run.status === 'failed' ? '' : run.result ?? '';
  const activity = run.status === 'running' && typeof run.metadata?.activity === 'string' ? run.metadata.activity.trim() : '';
  const stats = useMemo(() => (open ? usageStats(run.usage, t) : []), [open, run.usage, t]);
  return (
    <View className="overflow-hidden rounded-xl border border-border bg-background">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        className="flex-row items-center gap-2 px-3 py-2.5 active:bg-surface"
      >
        <RunHeader
          title={run.title || run.agentKind || run.id}
          meta={duration(run.startedAt, run.finishedAt)}
          chip={{ label: t(status.key), color: status.color }}
          footer={activity}
        />
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} className="text-muted" />
      </Pressable>
      {open ? (
        <View className="gap-2 px-3 pb-3">
          {run.task ? <SubagentText label={t('aside.subagentTask')} text={run.task} /> : null}
          {resultText ? <SubagentText label={t('aside.subagentResult')} text={resultText} /> : null}
          {errorText ? <Section label={t('aside.subagentError')}><NativeText selectable className="text-sm text-destructive">{errorText}</NativeText></Section> : null}
          <Section label={t('aside.subagentDetails')}>
            <DetailRow label={t('aside.subagentId')} value={run.agentId || run.id} />
            <DetailRow label={t('aside.subagentKind')} value={run.agentKind ?? ''} />
            <DetailRow label={t('aside.subagentStarted')} value={timeLabel(run.startedAt)} />
            <DetailRow label={t('aside.subagentFinished')} value={timeLabel(run.finishedAt)} />
            <DetailRow label={t('aside.subagentOutput')} value={run.outputFile ?? ''}>
              {run.outputFile ? <CopyValue value={run.outputFile} label={t('aside.subagentCopyPath')} /> : null}
            </DetailRow>
          </Section>
          {stats.length ? (
            <Section label={t('aside.subagentUsage')}>
              <View className="flex-row flex-wrap gap-1.5">
                {stats.map((stat) => <Tag key={stat.key}>{`${stat.text} ${stat.label}`}</Tag>)}
              </View>
            </Section>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

const subagentKeyExtractor = (run: SubagentRun) => run.id;
const renderSubagent = ({ item }: { item: SubagentRun }) => <SubagentCard run={item} />;

export function SubagentsPane({ runs }: { runs: readonly SubagentRun[] }) {
  const t = useT();
  if (!runs.length) {
    return (
      <View className="flex-1 p-3">
        <Text size="sm" className="text-muted">{t('aside.subagentEmpty')}</Text>
      </View>
    );
  }
  return (
    <FlatList
      className="flex-1"
      contentContainerClassName="gap-2 p-3"
      data={runs}
      keyExtractor={subagentKeyExtractor}
      renderItem={renderSubagent}
      initialNumToRender={15}
      maxToRenderPerBatch={10}
      windowSize={7}
    />
  );
}

const AGENT_CALL_DOT: Record<AgentCallStatus, string> = {
  running: 'bg-primary',
  waiting_permission: 'bg-warning',
  completed: 'bg-success',
  failed: 'bg-destructive',
  cancelled: 'bg-muted',
  interrupted: 'bg-warning',
};

/** The model and effort of a call's latest turn (the desktop's `turnDetails`). */
function turnDetails(call: AgentCallSession): string {
  const latest = call.turns[call.turns.length - 1];
  return [latest?.model, latest?.reasoningEffort].filter(Boolean).join(' · ');
}

function orderedCalls(calls: readonly AgentCallSession[]): AgentCallSession[] {
  const started = (call: AgentCallSession) => Date.parse(call.turns[call.turns.length - 1]?.startedAt ?? '') || 0;
  return [...calls].sort((left, right) => (
    Number(isActiveAgentCallStatus(right.status)) - Number(isActiveAgentCallStatus(left.status))
    || started(right) - started(left)
  ));
}

const CompactAgentCallRow = memo(function CompactAgentCallRow({
  backendId,
  parentConversationId,
  call,
  name,
  onOpenConversation,
  onLeave,
}: {
  backendId: string;
  parentConversationId: string;
  call: AgentCallSession;
  name: string;
  onOpenConversation?: (childConversationId: string) => void;
  onLeave?: () => void;
}) {
  const t = useT();
  const notify = useNotify();
  const openDetail = useOpenDetail();
  const [foreground] = useThemeColors(['foreground']);
  const [opening, setOpening] = useState(false);
  const [stoppingTurn, setStoppingTurn] = useState('');
  const latest = call.turns[call.turns.length - 1];
  const status = AGENT_CALL_STATUS[call.status];
  const stoppable = isActiveAgentCallStatus(call.status) && latest ? latest.childTurnId : '';
  const details = [
    call.status === 'cancelled' && latest?.stoppedBy === 'user' ? t('agentCalls.stoppedByUser') : '',
    turnDetails(call) || t('agentCalls.defaultModel'),
  ].filter(Boolean).join(' · ');

  const open = () => {
    if (opening) return;
    setOpening(true);
    void conversationActions.addChild(backendId, call.childConversationId, parentConversationId)
      .then(() => {
        if (onOpenConversation) {
          onOpenConversation(call.childConversationId);
        } else {
          onLeave?.();
          openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: call.childConversationId } });
        }
      })
      .catch((error: unknown) => {
        notify({ status: 'danger', title: t('agentCalls.openFailed'), description: error instanceof Error ? error.message : undefined });
      })
      .finally(() => setOpening(false));
  };

  const stop = () => {
    if (!stoppable || stoppingTurn === stoppable) return;
    setStoppingTurn(stoppable);
    void conversationActions.cancelChild(backendId, call.childConversationId, stoppable).catch((error: unknown) => {
      setStoppingTurn('');
      notify({ status: 'danger', title: t('agentCalls.stopFailed'), description: error instanceof Error ? error.message : undefined });
    });
  };

  return (
    <View className="flex-row items-center gap-1 rounded-xl border border-border bg-surface/40 px-2.5 py-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${t(status.key)}`}
        disabled={opening}
        onPress={open}
        className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-70"
      >
        <View className="size-7 items-center justify-center">
          <ProviderIcon provider={call.agent} color={foreground} size={18} />
          <View className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-background ${AGENT_CALL_DOT[call.status]}`} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-1.5">
            <Text size="sm" numberOfLines={1} className="shrink font-medium text-foreground">{name}</Text>
            <Tag tone={status.color}>{t(status.key)}</Tag>
          </View>
          <Text size="xs" numberOfLines={1} className="text-muted">{details}</Text>
        </View>
      </Pressable>
      {stoppable ? (
        <Button
          size="icon"
          variant="ghost"
          accessibilityLabel={t('agentCalls.stop')}
          disabled={stoppingTurn === stoppable}
          icon={iconSource('stop-circle-outline')}
          onPress={stop}
        />
      ) : null}
    </View>
  );
});

const agentCallKeyExtractor = (call: AgentCallSession) => call.childConversationId;

/**
 * Compact sorted list of agents this conversation called (ported from desktop's
 * `AgentCallsPanel`): active calls first, newest next; tapping opens the child
 * conversation in a workbench side-chat tab, and active calls offer Stop.
 */
export function AgentCallsPane({ backendId, conversationId, calls, onOpenConversation, onLeave }: {
  backendId: string;
  conversationId: string;
  calls: readonly AgentCallSession[];
  onOpenConversation?: (childConversationId: string) => void;
  onLeave?: () => void;
}) {
  const t = useT();
  const providers = useLinkStatus(backendId).providers;
  const sorted = useMemo(() => orderedCalls(calls), [calls]);
  const agentName = useCallback((agent: string) => (agent
    ? providers.find((item) => item.id === agent)?.displayName || providerDisplayName(agent)
    : t('agentCalls.unknownAgent')), [providers, t]);
  const renderCall = useCallback(({ item }: { item: AgentCallSession }) => (
    <CompactAgentCallRow
      backendId={backendId}
      parentConversationId={conversationId}
      call={item}
      name={item.presetName || agentName(item.agent)}
      onOpenConversation={onOpenConversation}
      onLeave={onLeave}
    />
  ), [agentName, backendId, conversationId, onLeave, onOpenConversation]);

  if (!sorted.length) {
    return (
      <View className="flex-1 p-3">
        <Text size="sm" className="text-muted">{t('agentCalls.empty')}</Text>
      </View>
    );
  }
  return (
    <FlatList
      className="flex-1"
      contentContainerClassName="gap-2 p-3"
      data={sorted}
      keyExtractor={agentCallKeyExtractor}
      renderItem={renderCall}
      initialNumToRender={15}
      maxToRenderPerBatch={10}
      windowSize={7}
    />
  );
}
