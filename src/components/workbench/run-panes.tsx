import type { AgentCallSession, AgentCallStatus } from '@todex/protocol/agentCalling';
import type { SshExecRun } from '@todex/protocol/ssh';
import type { SubagentRun, SubagentStatus } from '@todex/protocol/v2';
import { Accordion, Chip, Typography } from 'heroui-native';
import type { ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { Markdown } from '../chat/markdown';
import { formatMs, maskedSshOutput, usageStats } from './format';

type ChipColor = 'default' | 'accent' | 'success' | 'warning' | 'danger';

// Run cards follow the desktop's SubagentsPanel, AgentCallsPanel and
// SshExecPane: collapsed by default, status and timing in the header.

const SUBAGENT_STATUS: Record<SubagentStatus, { key: MessageKey; color: ChipColor }> = {
  queued: { key: 'aside.subagentQueued', color: 'default' },
  running: { key: 'aside.subagentRunning', color: 'accent' },
  completed: { key: 'aside.subagentCompleted', color: 'success' },
  failed: { key: 'aside.subagentFailed', color: 'danger' },
  cancelled: { key: 'aside.subagentCancelled', color: 'warning' },
};

const AGENT_CALL_STATUS: Record<AgentCallStatus, { key: MessageKey; color: ChipColor }> = {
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
    <View className="gap-1 rounded-xl bg-surface-secondary px-3 py-2">
      <Typography.Paragraph type="body-xs" color="muted">{label}</Typography.Paragraph>
      {children}
    </View>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <View className="flex-row items-center justify-between gap-3 py-1">
      <Typography.Paragraph type="body-xs" color="muted">{label}</Typography.Paragraph>
      <Text selectable numberOfLines={1} className="flex-1 text-right text-xs text-foreground">{value}</Text>
    </View>
  );
}

function RunHeader({ title, meta, chip, footer }: { title: string; meta: string; chip: { label: string; color: ChipColor }; footer?: string }) {
  return (
    <View className="flex-1 gap-1">
      <View className="flex-row items-center gap-2">
        <Typography.Paragraph type="body-sm" numberOfLines={2} className="flex-1">{title}</Typography.Paragraph>
        {meta ? <Typography.Paragraph type="body-xs" color="muted">{meta}</Typography.Paragraph> : null}
        <Chip size="sm" variant="soft" color={chip.color}>{chip.label}</Chip>
      </View>
      {footer ? <Typography.Paragraph type="body-xs" color="muted" numberOfLines={1}>{footer}</Typography.Paragraph> : null}
    </View>
  );
}

function RunList({ empty, children, count }: { empty: string; children: ReactNode; count: number }) {
  return (
    <ScrollView className="flex-1" contentContainerClassName="p-3">
      {count ? (
        <Accordion selectionMode="multiple" variant="surface">{children}</Accordion>
      ) : (
        <Typography.Paragraph type="body-sm" color="muted">{empty}</Typography.Paragraph>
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
          <Accordion.Item key={run.id} value={run.id}>
            <Accordion.Trigger>
              <RunHeader title={run.title || run.agentKind || run.id} meta={duration(run.startedAt, run.finishedAt)} chip={{ label: t(status.key), color: status.color }} footer={activity} />
              <Accordion.Indicator />
            </Accordion.Trigger>
            <Accordion.Content>
              <View className="gap-2 pb-2">
                {run.task ? <Section label={t('aside.subagentTask')}><Markdown text={run.task} /></Section> : null}
                {resultText ? <Section label={t('aside.subagentResult')}><Markdown text={resultText} /></Section> : null}
                {errorText ? <Section label={t('aside.subagentError')}><Text selectable className="text-sm text-danger">{errorText}</Text></Section> : null}
                <Section label={t('aside.subagentDetails')}>
                  <DetailRow label={t('aside.subagentId')} value={run.agentId || run.id} />
                  <DetailRow label={t('aside.subagentStarted')} value={timeLabel(run.startedAt)} />
                  <DetailRow label={t('aside.subagentFinished')} value={timeLabel(run.finishedAt)} />
                  <DetailRow label={t('aside.subagentOutput')} value={run.outputFile ?? ''} />
                </Section>
                {stats.length ? (
                  <Section label={t('aside.subagentUsage')}>
                    <View className="flex-row flex-wrap gap-1.5">
                      {stats.map((stat) => <Chip key={stat.key} size="sm" variant="secondary">{`${stat.text} ${stat.label}`}</Chip>)}
                    </View>
                  </Section>
                ) : null}
              </View>
            </Accordion.Content>
          </Accordion.Item>
        );
      })}
    </RunList>
  );
}

export function AgentCallsPane({ calls }: { calls: readonly AgentCallSession[] }) {
  const t = useT();
  return (
    <RunList empty={t('agentCalls.empty')} count={calls.length}>
      {calls.map((call) => {
        const status = AGENT_CALL_STATUS[call.status];
        return (
          <Accordion.Item key={call.childConversationId} value={call.childConversationId}>
            <Accordion.Trigger>
              <RunHeader
                title={call.title || call.agent || t('agentCalls.unknownAgent')}
                meta={call.turns.length > 1 ? t('agentCalls.turns', { count: call.turns.length }) : ''}
                chip={{ label: t(status.key), color: status.color }}
              />
              <Accordion.Indicator />
            </Accordion.Trigger>
            <Accordion.Content>
              <View className="gap-2 pb-2">
                {call.turns.map((turn) => (
                  <View key={turn.childTurnId} className="gap-2">
                    {turn.text ? <Section label={t('agentCalls.task')}><Markdown text={turn.text} /></Section> : null}
                    {turn.output ? <Section label={t('agentCalls.result')}><Markdown text={turn.output} /></Section> : null}
                    {turn.error ? <Section label={t('agentCalls.error')}><Text selectable className="text-sm text-danger">{turn.error.message}</Text></Section> : null}
                  </View>
                ))}
              </View>
            </Accordion.Content>
          </Accordion.Item>
        );
      })}
    </RunList>
  );
}

function sshStatus(run: SshExecRun, t: (key: MessageKey, params?: Record<string, string | number>) => string): { label: string; color: ChipColor } {
  if (run.status === 'running') return { label: t('sshExec.running'), color: 'accent' };
  if (run.status === 'cancelled' || run.failure === 'cancelled') return { label: t('sshExec.cancelled'), color: 'default' };
  if (run.status === 'failed' && run.exitCode === undefined) return { label: t('sshExec.failed'), color: 'danger' };
  if (run.exitCode === undefined) return { label: t('sshExec.completed'), color: 'success' };
  return { label: t('sshExec.exitCode', { code: run.exitCode }), color: run.exitCode === 0 ? 'success' : 'danger' };
}

export function SshExecPane({ runs }: { runs: readonly SshExecRun[] }) {
  const t = useT();
  const failed = runs.filter((run) => run.status === 'failed' || (run.exitCode !== undefined && run.exitCode !== 0)).length;
  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-2 border-b border-border px-3">
        <Typography.Paragraph type="body-sm" className="shrink-0">{t('sshExec.title')}</Typography.Paragraph>
        <Typography.Paragraph type="body-xs" color="muted" numberOfLines={1} className="flex-1">{t('sshExec.summary', { count: runs.length, failed })}</Typography.Paragraph>
      </View>
      <RunList empty={t('sshExec.empty')} count={runs.length}>
        {runs.map((run) => {
          const output = maskedSshOutput(run);
          const meta = typeof run.durationMs === 'number' ? formatMs(run.durationMs) : '';
          return (
            <Accordion.Item key={run.id} value={run.id}>
              <Accordion.Trigger>
                <RunHeader title={`${run.host}: ${run.command}`} meta={meta} chip={sshStatus(run, t)} />
                <Accordion.Indicator />
              </Accordion.Trigger>
              <Accordion.Content>
                <View className="gap-2 pb-2">
                  {run.cwd ? <DetailRow label={t('sshExec.cwd')} value={run.cwd} /> : null}
                  <ScrollView horizontal className="rounded-xl bg-surface-secondary" contentContainerClassName="px-3 py-2">
                    <Text selectable className="font-mono text-[12px] leading-[17px] text-foreground">{output || t('sshExec.noOutput')}</Text>
                  </ScrollView>
                  {run.outputTruncated ? <Typography.Paragraph type="body-xs" color="muted">{t('sshExec.outputTruncated')}</Typography.Paragraph> : null}
                </View>
              </Accordion.Content>
            </Accordion.Item>
          );
        })}
      </RunList>
    </View>
  );
}
