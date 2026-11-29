import type { NativeHistoryProvider, NativeHistorySession } from '@todex/protocol/v2';
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View, Pressable } from 'react-native';
import { useT } from '../../i18n';
import {
  AGE_OPTIONS,
  CAPACITY_OPTIONS,
  NATIVE_RETENTION_OPTIONS,
  NativeHistory,
  chosenSessions,
  formatDateTime,
  formatStorageBytes,
  hasThreshold,
  isLocked,
  pathName,
  visibleSessions,
  withCurrent,
  type SessionSort,
} from '../../session/nativeHistory';
import { useStore } from '../../session/store';
import { Dialog } from '../dialog';
import { iconSource } from '../icon';
import { ListGroup, ListGroupItem } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { SearchInput } from '../search-input';
import { Tag } from '../tag';
import { Checkbox } from '@todex/beui/beui/components/checkbox';
import type { PanelBackend } from './backend-scope';
import { SettingsSection } from './section';
import { SelectMenu } from './select-menu';
import { Button } from '@todex/beui/beui/components/button';
import { Spinner } from '../spinner';
import { Switch } from '@todex/beui/beui/components/switch';
import { Text } from '../text';

const OFF = 'off';
const NATIVE_DEFAULT = 'default';

/** A select id for a nullable number. */
const optionId = (value: number | null, none: string) => (value == null ? none : String(value));
const optionValue = (id: string, none: string) => (id === none ? null : Number(id));

/**
 * One agent's own session history on the picked backend (the desktop's
 * `NativeHistoryTab`): usage, the backend's automatic cleanup (plus Claude
 * Code's own retention), and the session list with selection and a
 * transcript view. Running sessions and those a TodeX conversation resumes
 * cannot be selected.
 */
export function NativeHistoryPanel({ backend, provider, label }: { backend: PanelBackend; provider: NativeHistoryProvider; label: string }) {
  const t = useT();
  const notify = useNotify();
  const model = useMemo(() => new NativeHistory(backend.api, provider, notify), [backend.api, provider, notify]);
  const state = useStore(model.state);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SessionSort>('oldest');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [confirm, setConfirm] = useState<'run' | 'clean' | null>(null);
  const { open } = backend;
  const { epoch } = backend.status;
  useEffect(() => () => model.dispose(), [model]);
  useEffect(() => {
    if (open) void model.refresh();
  }, [model, open, epoch]);

  const { info, sessions, totalBytes, measuredAt, loading, busy } = state;
  const policyState = state.policy;
  const policy = policyState?.policy;
  const displayName = backend.status.providers.find((item) => item.id === provider)?.displayName ?? label;
  const sizes = info?.capabilities.sizes ?? true;
  const canView = info?.capabilities.view ?? false;
  const capacity = sizes ? policy?.maxTotalBytes ?? null : null;
  const visible = useMemo(() => visibleSessions(sessions, query, sort, sizes), [query, sessions, sizes, sort]);
  const chosen = chosenSessions(sessions, selected);
  const chosenBytes = chosen.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0);
  const selectable = visible.filter((entry) => !isLocked(entry));
  const allSelected = selectable.length > 0 && selectable.every((entry) => selected.has(entry.id));

  const toggle = (ids: readonly string[], on: boolean) => setSelected((current) => {
    const next = new Set(current);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    return next;
  });

  const refreshButton = (
    <Button size="icon" variant="ghost" accessibilityLabel={t('cleanup.refreshAria')} disabled={loading} onPress={() => { void model.refresh(); }} icon={iconSource('refresh')} />
  );

  if (loading && !info && !sessions.length) return <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={t('cap.loading')} /></View>;
  if (!loading && info && !info.available) {
    return (
      <SettingsSection title={t('cleanup.agentTitle', { agent: displayName })} action={refreshButton}>
        <Notice description={t('cleanup.agentMissing', { agent: displayName })} />
      </SettingsSection>
    );
  }

  const lastRun = policyState?.lastRun;
  const nativeDays = info?.native?.cleanupPeriodDays ?? null;
  const runConfirm = confirm === 'run';

  return (
    <View className="gap-5">
      <SettingsSection title={t('cleanup.agentTitle', { agent: displayName })} hint={t('cleanup.agentHint', { agent: displayName })} action={refreshButton}>
        <View className="flex-row gap-3">
          <Stat label={t('cleanup.sessionCount')} value={String(sessions.length)} />
          <Stat label={t('cleanup.storage')} value={formatStorageBytes(totalBytes)} />
        </View>
        {capacity ? <CapacityBar used={totalBytes} capacity={capacity} /> : null}
        {info?.root ? <Text size="xs" numberOfLines={2} selectable className="px-1 font-mono text-muted">{info.root}</Text> : null}
        {provider === 'grok-build' ? <Text size="sm" className="px-1 text-muted">{t('cleanup.grokNote')}</Text> : null}
        {provider === 'devin' ? <Text size="sm" className="px-1 text-muted">{t('cleanup.devinNote')}</Text> : null}
        {measuredAt ? <Text size="xs" className="px-1 text-muted">{t('cleanup.measuredAt', { time: formatDateTime(measuredAt) })}</Text> : null}
      </SettingsSection>

      <SettingsSection title={t('cleanup.autoTitle')} hint={t('cleanup.agentAutoHint')}>
        <ListGroup>
          <ListGroupItem
            title={t('cleanup.autoTitle')}
            suffix={(
              <Switch accessibilityLabel={t('cleanup.autoTitle')} checked={policy?.enabled ?? false} disabled={!policy || Boolean(busy) || !hasThreshold(policy)} onCheckedChange={() => { if (policy) void model.savePolicy({ enabled: !policy.enabled }); }} />
            )}
          />
          <ListGroupItem
            title={t('cleanup.ageRule')}
            description={t('cleanup.ageHint')}
            wrapSuffix
            suffix={(
              <SelectMenu
                label={t('cleanup.ageRule')}
                value={optionId(policy?.maxAgeDays ?? null, OFF)}
                isDisabled={!policy || Boolean(busy)}
                options={[{ id: OFF, label: t('cleanup.off') }, ...withCurrent(AGE_OPTIONS, policy?.maxAgeDays ?? null).map((days) => ({ id: String(days), label: t('cleanup.days', { count: days }) }))]}
                onChange={(id) => { void model.savePolicy({ maxAgeDays: optionValue(id, OFF) }); }}
              />
            )}
          />
          {sizes ? (
            <ListGroupItem
              title={t('cleanup.capacityRule')}
              description={t('cleanup.capacityHint')}
              wrapSuffix
              suffix={(
                <SelectMenu
                  label={t('cleanup.capacityRule')}
                  value={optionId(policy?.maxTotalBytes ?? null, OFF)}
                  isDisabled={!policy || Boolean(busy)}
                  options={[{ id: OFF, label: t('cleanup.off') }, ...withCurrent(CAPACITY_OPTIONS, policy?.maxTotalBytes ?? null).map((bytes) => ({ id: String(bytes), label: formatStorageBytes(bytes) }))]}
                  onChange={(id) => { void model.savePolicy({ maxTotalBytes: optionValue(id, OFF) }); }}
                />
              )}
            />
          ) : null}
          {info?.native ? (
            <ListGroupItem
              title={t('cleanup.claudeRetention')}
              description={t('cleanup.claudeRetentionHint')}
              wrapSuffix
              suffix={(
                <SelectMenu
                  label={t('cleanup.claudeRetention')}
                  value={optionId(nativeDays, NATIVE_DEFAULT)}
                  isDisabled={Boolean(busy)}
                  options={[
                    { id: NATIVE_DEFAULT, label: t('cleanup.claudeRetentionDefault') },
                    ...withCurrent(NATIVE_RETENTION_OPTIONS, nativeDays).map((days) => ({ id: String(days), label: t('cleanup.days', { count: days }) })),
                  ]}
                  onChange={(id) => { void model.saveRetention(optionValue(id, NATIVE_DEFAULT)); }}
                />
              )}
            />
          ) : null}
        </ListGroup>
        <View className="flex-row flex-wrap items-center gap-3 px-1">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text size="sm" className="text-muted">
              {lastRun
                ? lastRun.error
                  ? t('cleanup.lastRunFailed', { time: formatDateTime(lastRun.at), error: lastRun.error })
                  : t('cleanup.lastRun', { time: formatDateTime(lastRun.at), count: lastRun.deleted, size: formatStorageBytes(lastRun.freedBytes) })
                : t('cleanup.neverRun')}
            </Text>
            {policy?.enabled && policyState?.nextRunAt ? <Text size="sm" className="text-muted">{t('cleanup.nextRun', { time: formatDateTime(policyState.nextRunAt) })}</Text> : null}
          </View>
          <Button size="sm" variant="secondary" disabled={!hasThreshold(policy) || Boolean(busy)} onPress={() => setConfirm('run')}>{t('cleanup.runNow')}</Button>
        </View>
      </SettingsSection>

      <SettingsSection>
        <View className="flex-row items-center gap-2">
          <SearchInput value={query} onChangeText={setQuery} placeholder={t('cleanup.search')} className="flex-1" />
          <SelectMenu
            label={t('cleanup.sort')}
            value={sort}
            options={[
              { id: 'oldest', label: t('cleanup.sortOldest') },
              { id: 'newest', label: t('cleanup.sortNewest') },
              ...(sizes ? [{ id: 'largest' as const, label: t('cleanup.sortLargest') }] : []),
            ]}
            onChange={setSort}
          />
        </View>
        <View className="flex-row flex-wrap items-center gap-3 px-1">
          <Checkbox
            checked={allSelected}
            indeterminate={!allSelected && selectable.some((entry) => selected.has(entry.id))}
            disabled={selectable.length === 0}
            onCheckedChange={(on) => toggle(selectable.map((entry) => entry.id), on)}
            label={t('cleanup.selectAll')}
          />
          <Text size="sm" className="flex-1 tabular-nums text-muted">
            {chosen.length ? (sizes ? t('cleanup.selectedSummary', { count: chosen.length, size: formatStorageBytes(chosenBytes) }) : t('cleanup.selectedCount', { count: chosen.length })) : ''}
          </Text>
          <Button size="sm" variant="destructive" disabled={!chosen.length || Boolean(busy)} onPress={() => setConfirm('clean')}>{t('cleanup.cleanSelected')}</Button>
        </View>
        {loading && !sessions.length ? <View className="min-h-24 items-center justify-center"><Spinner /></View>
          : visible.length ? (
            <ListGroup>
              {visible.map((entry) => (
                <SessionRow
                  key={entry.id}
                  entry={entry}
                  checked={selected.has(entry.id)}
                  onToggle={(on) => toggle([entry.id], on)}
                  onView={canView ? () => router.push({ pathname: '/settings/cli/[provider]/transcript', params: { provider, id: entry.id } }) : undefined}
                />
              ))}
            </ListGroup>
          ) : <Text size="sm" className="py-6 text-center text-muted">{query ? t('cleanup.noMatches') : t('cleanup.noSessions')}</Text>}
      </SettingsSection>

      <Dialog
        isOpen={confirm !== null}
        onClose={() => setConfirm(null)}
        title={runConfirm ? t('cleanup.confirmPolicyTitle') : t('cleanup.confirmSessionsTitle', { count: chosen.length })}
        description={runConfirm ? t('cleanup.confirmPolicyBody')
          : sizes ? t('cleanup.confirmSessionsBody', { size: formatStorageBytes(chosenBytes) }) : t('cleanup.confirmSessionsBodyNoSize')}
        actions={(
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirm(null)}>{t('common.cancel')}</Button>
            <Button variant="destructive" size="sm" onPress={() => {
                setConfirm(null);
                if (runConfirm) void model.runPolicy();
                else void model.clean(chosen.map((entry) => entry.id)).then((cleaned) => { if (cleaned) setSelected(new Set()); });
              }}>{runConfirm ? t('cleanup.runNow') : t('cleanup.cleanSelected')}</Button>
          </>
        )}
      />
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-1 gap-1 rounded-xl border border-border bg-surface px-4 py-3">
      <Text size="sm" className="text-muted">{label}</Text>
      <Text size="xl" className="font-semibold tabular-nums">{value}</Text>
    </View>
  );
}

/** How full the size limit is (the desktop's meter); warning from 90 %. */
function CapacityBar({ used, capacity }: { used: number; capacity: number }) {
  const t = useT();
  const ratio = Math.min(1, used / capacity);
  return (
    <View className="gap-1.5 px-1">
      <View className="flex-row items-center">
        <Text size="sm" className="flex-1 text-muted">{t('cleanup.capacityLabel')}</Text>
        <Text size="sm" className="tabular-nums text-muted">{`${formatStorageBytes(used)} / ${formatStorageBytes(capacity)}`}</Text>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={t('cleanup.capacityLabel')}
        accessibilityValue={{ min: 0, max: 100, now: Math.round(ratio * 100) }}
        className="h-2 overflow-hidden rounded-full bg-surface"
      >
        <View className={`h-full rounded-full ${ratio >= 0.9 ? 'bg-warning' : 'bg-primary'}`} style={{ width: `${ratio * 100}%` }} />
      </View>
    </View>
  );
}

function SessionRow({ entry, checked, onToggle, onView }: {
  entry: NativeHistorySession;
  checked: boolean;
  onToggle: (on: boolean) => void;
  onView?: () => void;
}) {
  const t = useT();
  const locked = isLocked(entry);
  const title = entry.title?.trim() || t('cleanup.untitledSession');
  const where = entry.cwd ? pathName(entry.cwd) : t('cleanup.unknownWorkspace');
  return (
    <View className="flex-row items-center gap-2 py-1 pl-4 pr-1">
      {/* The row is the control; the box only shows its state. */}
      <Pressable
        onPress={() => onToggle(!(checked && !locked))}
        disabled={locked}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: checked && !locked, disabled: locked }}
        accessibilityLabel={title}
        className="min-w-0 flex-1 flex-row items-start gap-3 py-1.5"
      >
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className="mt-0.5">
          <Checkbox checked={checked && !locked} disabled={locked} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} className="font-medium">{title}</Text>
          <Text size="xs" numberOfLines={1} className="text-muted">{`${where} · ${formatDateTime(entry.updatedAt)}`}</Text>
          <View className="flex-row items-center gap-1.5">
            {entry.running ? <Tag tone="warning">{t('cleanup.active')}</Tag> : entry.referencedBy.length ? <Tag tone="accent">{t('cleanup.inUseByTodex')}</Tag> : null}
            <Text size="xs" className="tabular-nums text-muted">{entry.bytes == null ? '—' : formatStorageBytes(entry.bytes)}</Text>
          </View>
        </View>
      </Pressable>
      {onView ? (
        <Button size="icon" variant="ghost" accessibilityLabel={t('cleanup.view')} onPress={onView} icon={iconSource('eye-outline')} />
      ) : null}
    </View>
  );
}
