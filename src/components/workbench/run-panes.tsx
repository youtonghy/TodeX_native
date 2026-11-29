import { isActiveAgentCallStatus, type AgentCallSession, type AgentCallStatus } from '@todex/protocol/agentCalling';
import type { SubagentRun, SubagentStatus } from '@todex/protocol/v2';
import { useState, type ReactNode } from 'react';
import { ScrollView, Text as NativeText, View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { Markdown } from '../chat/markdown';
import { Tag, type TagTone } from '../tag';
import { Collapsible } from '../collapsible';
import { formatMs, usageStats } from './format';
import { Text } from '../text';
import { Button } from '@todex/beui/beui/components/button';
import { useNotify } from '../notify';
import { useOpenDetail } from '../layout/use-open-detail';
import { conversationActions } from '../../session';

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

function DetailRow({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <View className="flex-row items-center justify-between gap-3 py-1">
      <Text size="xs" className="text-muted">{label}</Text>
      <Text size="xs" selectable numberOfLines={1} className="flex-1 text-right">{value}</Text>
    </View>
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

function RunList({ empty, children, count }: { empty: string; children: ReactNode; count: number }) {
  return (
    <ScrollView className="flex-1" contentContainerClassName="p-3">
      {count ? (
        <View className="gap-2">{children}</View>
      ) : (
        <Text size="sm" className="text-muted">{empty}</Text>
      )}
    </ScrollView>
  );
}

export function SubagentsPane({ runs }: { runs: readonly SubagentRun[] }) {
  const t = useT();
  return (
    <RunList empty={t('aside.subagentEmpty')} count={runs.length}>
      {runs.map((run) => {
        const status = SUBAGENT_STATUS[run.status];
        // A failed run's result is its error, as on the chat's tool cards.
        const errorText = run.error || (run.status === 'failed' ? run.result ?? '' : '');
        const resultText = run.status === 'failed' ? '' : run.result ?? '';
        const activity = run.status === 'running' && typeof run.metadata?.activity === 'string' ? run.metadata.activity.trim() : '';
        const stats = usageStats(run.usage, t);
        return (
          <Collapsible key={run.id} header={(
              <RunHeader title={run.title || run.agentKind || run.id} meta={duration(run.startedAt, run.finishedAt)} chip={{ label: t(status.key), color: status.color }} footer={activity} />
            )}>
              <View className="gap-2 pb-2">
                {run.task ? <Section label={t('aside.subagentTask')}><Markdown text={run.task} /></Section> : null}
                {resultText ? <Section label={t('aside.subagentResult')}><Markdown text={resultText} /></Section> : null}
                {errorText ? <Section label={t('aside.subagentError')}><NativeText selectable className="text-sm text-destructive">{errorText}</NativeText></Section> : null}
                <Section label={t('aside.subagentDetails')}>
                  <DetailRow label={t('aside.subagentId')} value={run.agentId || run.id} />
                  <DetailRow label={t('aside.subagentStarted')} value={timeLabel(run.startedAt)} />
                  <DetailRow label={t('aside.subagentFinished')} value={timeLabel(run.finishedAt)} />
                  <DetailRow label={t('aside.subagentOutput')} value={run.outputFile ?? ''} />
                </Section>
                {stats.length ? (
                  <Section label={t('aside.subagentUsage')}>
                    <View className="flex-row flex-wrap gap-1.5">
                      {stats.map((stat) => <Tag key={stat.key}>{`${stat.text} ${stat.label}`}</Tag>)}
                    </View>
                  </Section>
                ) : null}
              </View>
            </Collapsible>
        );
      })}
    </RunList>
  );
}

/**
 * Opens a child conversation in the chat, or cancels its running turn (the
 * desktop's `AgentCallCard` actions). Children are not in the backend's list,
 * so the conversation is read by id first.
 */
function AgentCallActions({ backendId, call, onLeave }: { backendId: string; call: AgentCallSession; onLeave?: () => void }) {
  const t = useT();
  const notify = useNotify();
  const openDetail = useOpenDetail();
  const [pending, setPending] = useState<'open' | 'cancel' | null>(null);
  const run = (kind: 'open' | 'cancel', work: () => Promise<void>, failure: MessageKey) => {
    setPending(kind);
    work().catch((error: unknown) => {
      notify({ status: 'danger', title: t(failure), description: error instanceof Error ? error.message : undefined });
    }).finally(() => setPending(null));
  };
  const latest = call.turns[call.turns.length - 1];
  return (
    <View className="flex-row flex-wrap justify-end gap-2">
      {isActiveAgentCallStatus(call.status) ? (
        <Button size="sm" variant="ghost" loading={pending === 'cancel'} disabled={pending !== null} onPress={() => run('cancel', () => (
          conversationActions.cancelChild(backendId, call.childConversationId, latest && isActiveAgentCallStatus(latest.status) ? latest.childTurnId : undefined)
        ), 'agentCalls.cancelFailed')}>
          {t('agentCalls.cancel')}
        </Button>
      ) : null}
      <Button size="sm" variant="secondary" loading={pending === 'open'} disabled={pending !== null} onPress={() => run('open', async () => {
        await conversationActions.addChild(backendId, call.childConversationId);
        onLeave?.();
        openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: call.childConversationId } });
      }, 'agentCalls.openFailed')}>
        {t('agentCalls.open')}
      </Button>
    </View>
  );
}

/** `onLeave`: the workbench is a sheet over the chat, which closes before a child conversation opens. */
export function AgentCallsPane({ backendId, calls, onLeave }: { backendId: string; calls: readonly AgentCallSession[]; onLeave?: () => void }) {
  const t = useT();
  return (
    <RunList empty={t('agentCalls.empty')} count={calls.length}>
      {calls.map((call) => {
        const status = AGENT_CALL_STATUS[call.status];
        return (
          <Collapsible key={call.childConversationId} header={(
              <RunHeader
                title={call.title || call.agent || t('agentCalls.unknownAgent')}
                meta={call.turns.length > 1 ? t('agentCalls.turns', { count: call.turns.length }) : ''}
                chip={{ label: t(status.key), color: status.color }}
              />
            )}>
              <View className="gap-2 pb-2">
                {call.turns.map((turn) => (
                  <View key={turn.childTurnId} className="gap-2">
                    {turn.text ? <Section label={t('agentCalls.task')}><Markdown text={turn.text} /></Section> : null}
                    {turn.output ? <Section label={t('agentCalls.result')}><Markdown text={turn.output} /></Section> : null}
                    {turn.error ? <Section label={t('agentCalls.error')}><NativeText selectable className="text-sm text-destructive">{turn.error.message}</NativeText></Section> : null}
                  </View>
                ))}
                <AgentCallActions backendId={backendId} call={call} onLeave={onLeave} />
              </View>
            </Collapsible>
        );
      })}
    </RunList>
  );
}
