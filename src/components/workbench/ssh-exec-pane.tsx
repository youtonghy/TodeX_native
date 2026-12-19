import {
  isSshFailureKind,
  isSshLoginPending,
  maskSshExecOutput,
  summarizeAgentOutputRedactions,
  type AgentOutputFilterCategory,
  type AgentOutputRedactions,
  type SshExecLogin,
  type SshExecRedactedValue,
  type SshExecRun,
  type SshExecTransfer,
  type SshFailureKind,
} from '@todex/protocol/ssh';
import * as Clipboard from 'expo-clipboard';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, Text as NativeText, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { createStore, useStore } from '../../session/store';
import { formatBytes } from '../format';
import { Icon, iconSource } from '../icon';
import { useNotify } from '../notify';
import { Tag, type TagTone } from '../tag';
import {
  countLines,
  formatClock,
  formatMs,
  isSshExecFailed,
  sshExecClearOf,
  sshExecTranscript,
  sshExecTurns,
  stripAnsi,
  visibleSshExecs,
  type SshExecClear,
} from './format';
import { Button } from '@todex/beui/beui/components/button';
import { Spinner } from '../spinner';
import { Text } from '../text';

// The agent's `ssh_exec` calls as a log, ported from the desktop's
// `SshExecPane`: host and failure filters, turn separators, the login each
// call waited on, values hidden from the agent behind a tap, copy and clear.

type Translate = ReturnType<typeof useT>;

/** Lines shown before an output block collapses behind "show all". */
const COLLAPSED_LINES = 12;
/** Distance from the bottom (pt) that still counts as following the log. */
const FOLLOW_THRESHOLD = 40;

const FAILURE_LABEL_KEYS: Record<SshFailureKind, MessageKey> = {
  hostKeyUnverified: 'ssh.failure.hostKeyUnverified',
  hostKeyChanged: 'ssh.failure.hostKeyChanged',
  authenticationFailed: 'ssh.failure.authenticationFailed',
  unreachable: 'ssh.failure.unreachable',
  timedOut: 'ssh.failure.timedOut',
  other: 'ssh.failure.other',
};

const FAILURE_HINT_KEYS: Record<SshFailureKind, MessageKey> = {
  hostKeyUnverified: 'ssh.hint.hostKeyUnverified',
  hostKeyChanged: 'ssh.hint.hostKeyChanged',
  authenticationFailed: 'ssh.hint.authenticationFailed',
  unreachable: 'ssh.hint.unreachable',
  timedOut: 'ssh.hint.timedOut',
  other: 'ssh.hint.other',
};

const REDACTION_LABEL_KEYS: Record<AgentOutputFilterCategory, MessageKey> = {
  privateKey: 'sshExec.redaction.privateKey',
  publicKey: 'sshExec.redaction.publicKey',
  credential: 'sshExec.redaction.credential',
  bankCard: 'sshExec.redaction.bankCard',
  idCard: 'sshExec.redaction.idCard',
  proxyCredential: 'sshExec.redaction.proxyCredential',
  urlToken: 'sshExec.redaction.urlToken',
  highEntropy: 'sshExec.redaction.highEntropy',
  uuid: 'sshExec.redaction.uuid',
  email: 'sshExec.redaction.email',
  phone: 'sshExec.redaction.phone',
  publicIp: 'sshExec.redaction.publicIp',
};

/** "Clear view" per conversation, bounded in memory for this app session only (the desktop keeps it the same way). */
const MAX_CLEAR_ENTRIES = 64;
const clears = createStore<Record<string, SshExecClear>>({});

function recordClear(conversationId: string, value: SshExecClear): void {
  clears.set((all) => {
    const next = { ...all };
    delete next[conversationId];
    next[conversationId] = value;
    const keys = Object.keys(next);
    while (keys.length > MAX_CLEAR_ENTRIES) {
      const oldest = keys.shift();
      if (oldest) delete next[oldest];
    }
    return next;
  });
}

function runStatus(run: SshExecRun, t: Translate): { label: string; tone: TagTone; hint: string } {
  if (run.status === 'running') return { label: t('sshExec.running'), tone: 'accent', hint: '' };
  if (run.status === 'cancelled' || run.failure === 'cancelled') return { label: t('sshExec.cancelled'), tone: 'default', hint: '' };
  if (run.status === 'failed') {
    const kind = isSshFailureKind(run.failure) ? run.failure : 'other';
    return { label: t(FAILURE_LABEL_KEYS[kind]), tone: 'warning', hint: t(FAILURE_HINT_KEYS[kind]) };
  }
  if (run.transfer) return { label: t(run.transfer.direction === 'upload' ? 'sshExec.transfer.uploaded' : 'sshExec.transfer.downloaded'), tone: 'success', hint: '' };
  if (run.exitCode === undefined) return { label: t('sshExec.completed'), tone: 'success', hint: '' };
  return { label: t('sshExec.exitCode', { code: run.exitCode }), tone: run.exitCode === 0 ? 'success' : 'danger', hint: '' };
}

function redactionKind(value: SshExecRedactedValue, t: Translate): string {
  const key = REDACTION_LABEL_KEYS[value.category as AgentOutputFilterCategory];
  return key ? t(key) : t('sshExec.redactedValueGeneric');
}

/** Ticks while the call runs; kept apart so only this text renders again. */
function LiveDuration({ startedAt }: { startedAt?: string }) {
  const started = startedAt ? Date.parse(startedAt) : NaN;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return Number.isFinite(started) ? <>{formatMs(Math.max(0, now - started))}</> : null;
}

function LoginLine({ login }: { login: SshExecLogin }) {
  const t = useT();
  const pending = isSshLoginPending(login);
  const label = pending ? t('sshExec.login.pending')
    : login.status === 'connected' ? t(login.remembered ? 'sshExec.login.connectedRemembered' : 'sshExec.login.connected')
      : t(login.status === 'pending' || login.status === 'timedOut' ? 'sshExec.login.timedOut' : login.status === 'declined' ? 'sshExec.login.declined' : 'sshExec.login.cancelled');
  return (
    <View className="flex-row items-center gap-1.5">
      {pending ? <Spinner size="small" /> : null}
      <Text size="xs" className="text-muted">{label}</Text>
    </View>
  );
}

function RedactionsLine({ redactions }: { redactions: AgentOutputRedactions }) {
  const t = useT();
  const { total, items } = summarizeAgentOutputRedactions(redactions);
  if (!total) return null;
  const details = items
    .map((item) => t('sshExec.redactionItem', { label: t(REDACTION_LABEL_KEYS[item.category]), count: item.count }))
    .join(t('sshExec.redactionSeparator'));
  return (
    <View className="flex-row items-start gap-1.5">
      <Icon name="shield-checkmark-outline" size={13} className="mt-px text-muted" />
      <Text size="xs" className="flex-1 text-muted">{t('sshExec.redactions', { count: total, details })}</Text>
    </View>
  );
}

/** A transfer's size: bytes under a kilobyte, as the desktop's `formatBytes`. */
function transferSize(bytes: number): string {
  return bytes < 1024 ? `${bytes}\u00a0B` : formatBytes(bytes);
}

/**
 * What an `ssh_upload` / `ssh_download` copied, in place of a command line
 * (the desktop's `SshExecTransferBlock`): both ends, then, once done, the
 * size and how the copy was checked.
 */
function TransferBlock({ run, transfer }: { run: SshExecRun; transfer: SshExecTransfer }) {
  const t = useT();
  const upload = transfer.direction === 'upload';
  const local = { place: t('sshExec.transfer.thisMachine'), path: transfer.localPath };
  const remote = { place: run.host, path: transfer.remotePath };
  const rows: [MessageKey, { place: string; path: string }][] = [['sshExec.transfer.from', upload ? local : remote], ['sshExec.transfer.to', upload ? remote : local]];
  const done = run.status === 'completed' && transfer.sizeBytes !== undefined;
  return (
    <View className="gap-1.5 rounded-lg bg-background px-2.5 py-2">
      <View className="flex-row items-start gap-2">
        <View accessible accessibilityLabel={t(upload ? 'sshExec.transfer.upload' : 'sshExec.transfer.download')}>
          <Icon name={upload ? 'upload-outline' : 'download-outline'} size={14} className="mt-0.5 text-muted" />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          {rows.map(([label, value]) => (
            <View key={label} className="flex-row items-start gap-2">
              <Text size="xs" className="text-muted">{t(label)}</Text>
              <Text size="xs" selectable className="min-w-0 flex-1">
                <Text size="xs" className="text-muted">{`${value.place} `}</Text>
                <NativeText className="font-mono text-[12px] text-foreground">{value.path}</NativeText>
              </Text>
            </View>
          ))}
        </View>
      </View>
      {done && transfer.sizeBytes !== undefined ? (
        <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1 pl-5.5">
          <Text size="xs" className="text-muted">{transferSize(transfer.sizeBytes)}</Text>
          {transfer.sha256 ? <NativeText className="font-mono text-[12px] text-muted">{`sha256 ${transfer.sha256.slice(0, 12)}…`}</NativeText> : null}
          <View className="flex-row items-center gap-1">
            <Icon name="shield-checkmark-outline" size={13} className="text-muted" />
            <Text size="xs" className="text-muted">{t(transfer.remoteSha256 ? 'sshExec.transfer.verifiedHash' : 'sshExec.transfer.verifiedSize', { host: run.host })}</Text>
          </View>
          {transfer.replaced ? <Text size="xs" className="text-muted">{t('sshExec.transfer.replaced')}</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

/** Memoizes ANSI stripping per immutable output chunk so appending chunks stays O(delta). */
const strippedChunkCache = new WeakMap<SshExecRun['output'][number], string>();
function strippedChunkData(chunk: SshExecRun['output'][number]): string {
  const cached = strippedChunkCache.get(chunk);
  if (cached !== undefined) return cached;
  const cleaned = stripAnsi(chunk.data);
  strippedChunkCache.set(chunk, cleaned);
  return cleaned;
}

/** One call; memoized on the run object, which the runtime replaces only when that call changes. */
const SshExecCard = memo(function SshExecCard({ run }: { run: SshExecRun }) {
  const t = useT();
  const notify = useNotify();
  const [commandOpen, setCommandOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Values hidden from the agent stay covered until tapped (the desktop scratches them off).
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());
  const status = runStatus(run, t);
  const running = run.status === 'running';
  const failed = isSshExecFailed(run);
  const output = useMemo(() => {
    const chunks = run.output.map((chunk) => ({ stream: chunk.stream, data: strippedChunkData(chunk) }));
    const text = chunks.map((chunk) => chunk.data).join('');
    return { chunks, segments: maskSshExecOutput(chunks, run.redactedValues), text, lines: countLines(text) };
  }, [run.output, run.redactedValues]);
  const collapsible = output.lines > COLLAPSED_LINES;
  const clamped = collapsible && !expanded;
  // A connection failure without output shows only its hint; a transfer
  // shows output only for the reason it failed.
  const showOutput = run.transfer ? Boolean(output.text) : Boolean(output.text) || running || !status.hint;
  const copy = (text: string, done: MessageKey) => {
    Clipboard.setStringAsync(text).then(
      () => notify({ status: 'success', title: t(done) }),
      () => notify({ status: 'danger', title: t('sshExec.copyFailed') }),
    );
  };
  const reveal = (key: string) => setRevealed((current) => new Set(current).add(key));

  let body;
  if (clamped && running) {
    // A collapsed running call shows its newest lines, like a terminal tail (nothing is hidden before it completes).
    const tail = output.text.replace(/\n$/, '').split('\n').slice(-COLLAPSED_LINES).join('\n');
    body = <NativeText selectable className="font-mono text-[12px] leading-[17px] text-foreground">{tail}</NativeText>;
  } else {
    body = (
      <NativeText selectable numberOfLines={clamped ? COLLAPSED_LINES : undefined} className="font-mono text-[12px] leading-[17px] text-foreground">
        {output.chunks.map((chunk, index) => (
          <NativeText key={index} className={chunk.stream === 'stderr' ? 'text-destructive' : undefined}>
            {output.segments[index].map((segment, part) => {
              const key = `${index}:${part}`;
              if (!segment.redacted || revealed.has(key)) return segment.text;
              return (
                <NativeText
                  key={key}
                  accessibilityRole="button"
                  accessibilityLabel={t('sshExec.redactedValue', { kind: redactionKind(segment.redacted, t) })}
                  accessibilityHint={t('sshExec.redactedValueHintTouch')}
                  onPress={() => reveal(key)}
                  className="bg-muted text-muted"
                >
                  {'•'.repeat(Math.min(12, Math.max(6, segment.text.length)))}
                </NativeText>
              );
            })}
          </NativeText>
        ))}
      </NativeText>
    );
  }

  return (
    <View className={`gap-2 rounded-xl border bg-surface p-3 ${running ? 'border-primary/50' : failed ? 'border-destructive/50' : 'border-border'}`}>
      <View className="flex-row items-center gap-2">
        <Text size="sm" numberOfLines={1} className="min-w-0 shrink font-semibold">{run.host || '—'}</Text>
        <Text size="xs" className="text-muted">{formatClock(run.startedAt, true)}</Text>
        <View className="flex-1" />
        <Text size="xs" className="text-muted">
          {running ? <LiveDuration startedAt={run.startedAt} /> : run.durationMs !== undefined ? formatMs(run.durationMs) : null}
        </Text>
        <Tag tone={status.tone}>{status.label}</Tag>
      </View>
      {run.transfer ? <TransferBlock run={run} transfer={run.transfer} /> : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: commandOpen }}
          onPress={() => setCommandOpen((open) => !open)}
          className="flex-row items-start gap-1.5 rounded-lg bg-surface px-2 py-1.5"
        >
          <NativeText className="font-mono text-[12px] text-primary">$</NativeText>
          <NativeText numberOfLines={commandOpen ? undefined : 2} className="flex-1 font-mono text-[12px] text-foreground">{run.command || '…'}</NativeText>
        </Pressable>
      )}
      {run.cwd ? <Text size="xs" numberOfLines={1} className="text-muted">{`${t('sshExec.cwd')} ${run.cwd}`}</Text> : null}
      {run.login ? <LoginLine login={run.login} /> : null}
      {status.hint ? <View className="rounded-lg bg-warning/10 px-2.5 py-1.5"><Text size="xs" className="text-warning">{status.hint}</Text></View> : null}
      {showOutput ? (
        <ScrollView horizontal className="rounded-lg bg-surface" contentContainerClassName="px-2.5 py-2">
          {output.text || running ? body : <Text size="xs" className="italic text-muted">{t('sshExec.noOutput')}</Text>}
        </ScrollView>
      ) : null}
      {run.outputTruncated ? <Text size="xs" className="text-muted">{t('sshExec.outputTruncated')}</Text> : null}
      {run.redactions ? <RedactionsLine redactions={run.redactions} /> : null}
      <View className="flex-row flex-wrap gap-1">
        {collapsible ? (
          <Button size="sm" variant="link" className="px-1" onPress={() => setExpanded((open) => !open)}>{expanded ? t('sshExec.collapse') : t('sshExec.expand', { lines: output.lines })}</Button>
        ) : null}
        {run.transfer?.sha256 ? (
          <Button size="sm" variant="link" className="px-1" onPress={() => copy(run.transfer?.sha256 ?? '', 'sshExec.transfer.hashCopied')}>{t('sshExec.transfer.copyHash')}</Button>
        ) : run.command && !run.transfer ? (
          <Button size="sm" variant="link" className="px-1" onPress={() => copy(run.command, 'sshExec.commandCopied')}>{t('sshExec.copyCommand')}</Button>
        ) : null}
        {!running && output.text ? (
          <Button size="sm" variant="link" className="px-1" onPress={() => copy(output.text, 'sshExec.outputCopied')}>{t('sshExec.copyOutput')}</Button>
        ) : null}
        {revealed.size ? (
          <Button size="sm" variant="link" className="px-1" onPress={() => setRevealed(new Set())}>{t('sshExec.coverAgain')}</Button>
        ) : null}
      </View>
    </View>
  );
});

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      className={`max-w-48 rounded-full px-3 py-1 ${selected ? 'bg-primary' : 'bg-surface'}`}
    >
      <Text size="xs" numberOfLines={1} className={selected ? 'text-on-primary' : 'text-foreground'}>{label}</Text>
    </Pressable>
  );
}

type Row = { type: 'turn'; id: string; label: string } | { type: 'run'; id: string; run: SshExecRun };

/**
 * Every agent `ssh_exec` call of the conversation, oldest first. While the
 * reader is at the bottom, new calls and output keep it there; once they
 * scroll up, a "new results" button appears instead.
 */
export function SshExecPane({ conversationId, runs }: { conversationId: string; runs: readonly SshExecRun[] }) {
  const t = useT();
  const notify = useNotify();
  const clear = useStore(clears, (all) => all[conversationId]);
  const shown = useMemo(() => visibleSshExecs(runs, clear), [clear, runs]);
  const turns = useMemo(() => sshExecTurns(runs), [runs]);
  const hosts = useMemo(() => [...new Set(shown.map((run) => run.host).filter(Boolean))], [shown]);
  const [hostFilter, setHostFilter] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const host = hosts.includes(hostFilter) ? hostFilter : '';
  const filtered = useMemo(
    () => shown.filter((run) => (!host || run.host === host) && (!failedOnly || isSshExecFailed(run))),
    [failedOnly, host, shown],
  );
  const failedCount = useMemo(() => shown.filter(isSshExecFailed).length, [shown]);

  const rows = useMemo(() => {
    const result: Row[] = [];
    let lastTurn: string | undefined;
    for (const run of filtered) {
      if (run.turnId && run.turnId !== lastTurn) {
        lastTurn = run.turnId;
        const turn = turns.get(run.turnId);
        const time = formatClock(turn?.startedAt, false);
        if (turn) result.push({ type: 'turn', id: `turn:${run.turnId}`, label: time ? t('sshExec.turn', { n: turn.ordinal, time }) : t('sshExec.turnNoTime', { n: turn.ordinal }) });
      }
      result.push({ type: 'run', id: run.id, run });
    }
    return result;
  }, [filtered, turns, t]);

  const list = useRef<FlatList<Row>>(null);
  const following = useRef(true);
  const [behind, setBehind] = useState(false);
  const toBottom = useCallback(() => {
    list.current?.scrollToEnd({ animated: false });
    following.current = true;
    setBehind(false);
  }, []);
  // Changing what is shown starts from the newest.
  useEffect(() => { following.current = true; }, [clear, failedOnly, host]);
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    following.current = contentSize.height - contentOffset.y - layoutMeasurement.height < FOLLOW_THRESHOLD;
    if (following.current) setBehind(false);
  };

  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-2 border-b border-border pl-3 pr-1">
        <Text size="sm" className="shrink-0">{t('sshExec.title')}</Text>
        <Text size="xs" numberOfLines={1} className="flex-1 text-muted">{t('sshExec.summary', { count: shown.length, failed: failedCount })}</Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('sshExec.copyAll')} disabled={!filtered.length} onPress={() => {
            Clipboard.setStringAsync(sshExecTranscript(filtered)).then(
              () => notify({ status: 'success', title: t('sshExec.allCopied') }),
              () => notify({ status: 'danger', title: t('sshExec.copyFailed') }),
            );
          }} icon={iconSource('copy-outline')} />
        <Button size="icon" variant="ghost" accessibilityLabel={t('sshExec.clearView')} disabled={!shown.length} onPress={() => recordClear(conversationId, sshExecClearOf(runs))} icon={iconSource('trash-outline')} />
      </View>
      {shown.length ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="max-h-11 grow-0" contentContainerClassName="items-center gap-1.5 px-3 py-2">
          <Chip label={t('sshExec.allHosts')} selected={!host} onPress={() => setHostFilter('')} />
          {hosts.map((name) => <Chip key={name} label={name} selected={host === name} onPress={() => setHostFilter(name)} />)}
          <View className="mx-1 h-4 w-px bg-border" />
          <Chip label={t('sshExec.failedOnly')} selected={failedOnly} onPress={() => setFailedOnly((value) => !value)} />
        </ScrollView>
      ) : null}
      <View className="flex-1">
        <FlatList
          ref={list}
          className="flex-1"
          contentContainerClassName="gap-2.5 p-3"
          data={rows}
          keyExtractor={(row) => row.id}
          renderItem={({ item }) => (item.type === 'turn' ? (
            <View accessibilityRole="none" className="flex-row items-center gap-2 pt-1">
              <View className="h-px flex-1 bg-border" />
              <Text size="xs" className="text-muted">{item.label}</Text>
              <View className="h-px flex-1 bg-border" />
            </View>
          ) : <SshExecCard run={item.run} />)}
          onScroll={onScroll}
          scrollEventThrottle={64}
          onContentSizeChange={() => {
            if (following.current) list.current?.scrollToEnd({ animated: false });
            else setBehind(true);
          }}
          ListEmptyComponent={(
            <Text size="sm" className="p-3 text-center text-muted">{shown.length ? t('sshExec.filteredEmpty') : t('sshExec.empty')}</Text>
          )}
        />
        {behind ? (
          <View className="absolute bottom-3 left-0 right-0 items-center" pointerEvents="box-none">
            <Button size="sm" className="rounded-full" onPress={toBottom} startIcon={iconSource('arrow-down')}>{t('sshExec.newResults')}</Button>
          </View>
        ) : null}
      </View>
    </View>
  );
}
