import type { ConversationStorageEntry } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { Checkbox } from '@todex/beui/beui/components/checkbox';
import { Switch } from '@todex/beui/beui/components/switch';
import { ProviderIcon } from '../../components/conversations/sidebar-icons';
import { Dialog } from '../../components/dialog';
import { iconSource } from '../../components/icon';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { Notice } from '../../components/notice';
import { useNotify } from '../../components/notify';
import { SearchInput } from '../../components/search-input';
import { BackendGate, BackendScopeRow, usePanelBackend, type PanelBackend } from '../../components/settings/backend-scope';
import { SettingsSection } from '../../components/settings/section';
import { SelectMenu } from '../../components/settings/select-menu';
import { Spinner } from '../../components/spinner';
import { Tag } from '../../components/tag';
import { Text } from '../../components/text';
import { useThemeColors } from '../../components/use-theme-colors';
import { useT } from '../../i18n';
import { conversationActions, conversationList } from '../../session';
import {
  AGE_OPTIONS,
  CAPACITY_OPTIONS,
  formatDateTime,
  formatStorageBytes,
  hasThreshold,
  pathName,
  withCurrent,
  type SessionSort,
} from '../../session/nativeHistory';
import { useStore } from '../../session/store';
import { TodexHistory, chosenEntries, isActiveEntry, visibleEntries } from '../../session/todexHistory';
import { useWantTitles } from '../../session/useConversations';

const OFF = 'off';
const optionId = (value: number | null) => (value == null ? OFF : String(value));
const optionValue = (id: string) => (id === OFF ? null : Number(id));

/**
 * TodeX's own conversation history on the picked backend (the desktop's
 * `TodexHistoryCleanup`, Settings → General → TodeX conversations): usage,
 * the backend's automatic cleanup policy and manual cleanup of picked
 * conversations, for good. Running ones cannot be picked; private ones are
 * not listed. Titles are the conversation list's, decrypted as rows show.
 */
export default function HistoryCleanupScreen() {
  const t = useT();
  const backend = usePanelBackend();
  return (
    <>
      <Stack.Screen options={{ title: t('cleanup.todexTitle') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4 pb-10">
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          {/* Keyed by backend so a switch starts from that backend's own data. */}
          {backend.profile ? <HistoryPanel key={backend.profile.id} backendId={backend.profile.id} backend={backend} /> : null}
        </BackendGate>
      </ScrollView>
    </>
  );
}

function HistoryPanel({ backendId, backend }: { backendId: string; backend: PanelBackend }) {
  const t = useT();
  const notify = useNotify();
  const model = useMemo(() => new TodexHistory({
    api: backend.api,
    forget: (ids) => conversationActions.forgetConversations(backendId, ids),
    isPrivate: (id) => conversationList.find(backendId, id)?.ephemeral === true,
    notify,
  }), [backend.api, backendId, notify]);
  const state = useStore(model.state);
  const listed = useStore(conversationList.byBackend, (all) => all[backendId]?.conversations);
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

  const { entries, totalBytes, measuredAt, loading, busy, unsupported } = state;
  const titles = useMemo(() => new Map((listed ?? []).map((item) => [item.id, item.title] as const)), [listed]);
  const untitled = t('cleanup.untitled');
  const titleOf = useCallback((entry: ConversationStorageEntry) => titles.get(entry.id)?.trim() || entry.title?.trim() || untitled, [titles, untitled]);
  const visible = useMemo(() => visibleEntries(entries, titleOf, query, sort), [entries, query, sort, titleOf]);
  useWantTitles(backendId, useMemo(() => entries.map((entry) => entry.id), [entries]));
  const chosen = chosenEntries(entries, selected);
  const chosenBytes = chosen.reduce((sum, entry) => sum + entry.bytes, 0);
  const selectable = visible.filter((entry) => !isActiveEntry(entry));
  const allSelected = selectable.length > 0 && selectable.every((entry) => selected.has(entry.id));

  const toggle = useCallback((ids: readonly string[], on: boolean) => setSelected((current) => {
    const next = new Set(current);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    return next;
  }), []);

  if (unsupported) return <Notice status="warning" description={t('cleanup.unsupported')} />;
  if (loading && !entries.length && state.policy === undefined) {
    return <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={t('cap.loading')} /></View>;
  }

  const policyState = state.policy;
  const policy = policyState?.policy;
  const capacity = policy?.maxTotalBytes ?? null;
  const lastRun = policyState?.lastRun;
  const runConfirm = confirm === 'run';
  const note = t('cleanup.pinnedArchivedNote');

  return (
    <View className="gap-5">
      <SettingsSection
        title={t('cleanup.todexTitle')}
        hint={t('cleanup.todexHint')}
        action={<Button size="icon" variant="ghost" accessibilityLabel={t('cleanup.refreshAria')} disabled={loading} onPress={() => { void model.refresh(); }} icon={iconSource('refresh')} />}
      >
        <View className="flex-row gap-3">
          <Stat label={t('cleanup.count')} value={String(entries.length)} />
          <Stat label={t('cleanup.storage')} value={formatStorageBytes(totalBytes)} />
        </View>
        {capacity ? <CapacityBar used={totalBytes} capacity={capacity} /> : null}
        {measuredAt ? <Text size="xs" className="px-1 text-muted">{t('cleanup.measuredAt', { time: formatDateTime(measuredAt) })}</Text> : null}
      </SettingsSection>

      {policyState ? (
        <SettingsSection title={t('cleanup.autoTitle')} hint={`${t('cleanup.autoHint')}\n${note}`}>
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
                  value={optionId(policy?.maxAgeDays ?? null)}
                  isDisabled={!policy || Boolean(busy)}
                  options={[{ id: OFF, label: t('cleanup.off') }, ...withCurrent(AGE_OPTIONS, policy?.maxAgeDays ?? null).map((days) => ({ id: String(days), label: t('cleanup.days', { count: days }) }))]}
                  onChange={(id) => { void model.savePolicy({ maxAgeDays: optionValue(id) }); }}
                />
              )}
            />
            <ListGroupItem
              title={t('cleanup.capacityRule')}
              description={t('cleanup.capacityHint')}
              wrapSuffix
              suffix={(
                <SelectMenu
                  label={t('cleanup.capacityRule')}
                  value={optionId(policy?.maxTotalBytes ?? null)}
                  isDisabled={!policy || Boolean(busy)}
                  options={[{ id: OFF, label: t('cleanup.off') }, ...withCurrent(CAPACITY_OPTIONS, policy?.maxTotalBytes ?? null).map((bytes) => ({ id: String(bytes), label: formatStorageBytes(bytes) }))]}
                  onChange={(id) => { void model.savePolicy({ maxTotalBytes: optionValue(id) }); }}
                />
              )}
            />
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
              {policy?.enabled && policyState.nextRunAt ? <Text size="sm" className="text-muted">{t('cleanup.nextRun', { time: formatDateTime(policyState.nextRunAt) })}</Text> : null}
            </View>
            <Button size="sm" variant="secondary" disabled={!hasThreshold(policy) || Boolean(busy)} onPress={() => setConfirm('run')}>{t('cleanup.runNow')}</Button>
          </View>
        </SettingsSection>
      ) : null}

      <SettingsSection>
        <View className="flex-row items-center gap-2">
          <SearchInput value={query} onChangeText={setQuery} placeholder={t('cleanup.search')} className="flex-1" />
          <SelectMenu
            label={t('cleanup.sort')}
            value={sort}
            options={[
              { id: 'oldest', label: t('cleanup.sortOldest') },
              { id: 'newest', label: t('cleanup.sortNewest') },
              { id: 'largest', label: t('cleanup.sortLargest') },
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
            {chosen.length ? t('cleanup.selectedSummary', { count: chosen.length, size: formatStorageBytes(chosenBytes) }) : ''}
          </Text>
          <Button size="sm" variant="destructive" disabled={!chosen.length || Boolean(busy)} onPress={() => setConfirm('clean')}>{t('cleanup.cleanSelected')}</Button>
        </View>
        {loading && !entries.length ? <View className="min-h-24 items-center justify-center"><Spinner /></View>
          : visible.length ? (
            <ListGroup>
              {visible.map((entry) => (
                <EntryRow key={entry.id} entry={entry} title={titleOf(entry)} checked={selected.has(entry.id)} onToggle={toggle} />
              ))}
            </ListGroup>
          ) : <Text size="sm" className="py-6 text-center text-muted">{query ? t('cleanup.noMatches') : t('cleanup.empty')}</Text>}
      </SettingsSection>

      <Dialog
        isOpen={confirm !== null}
        onClose={() => setConfirm(null)}
        title={runConfirm ? t('cleanup.confirmPolicyTitle') : t('cleanup.confirmSelectedTitle', { count: chosen.length })}
        description={`${runConfirm ? t('cleanup.confirmPolicyBody') : t('cleanup.confirmSelectedBody', { size: formatStorageBytes(chosenBytes) })}\n${note}`}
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

/** One conversation; memoized so a selection change renders only the rows it touches. */
const EntryRow = memo(function EntryRow({ entry, title, checked, onToggle }: {
  entry: ConversationStorageEntry;
  title: string;
  checked: boolean;
  onToggle: (ids: readonly string[], on: boolean) => void;
}) {
  const t = useT();
  const [muted = 'transparent'] = useThemeColors(['muted']);
  const locked = isActiveEntry(entry);
  const on = checked && !locked;
  return (
    <View className="flex-row items-center gap-2 py-1 pl-4 pr-3">
      {/* The row is the control; the box only shows its state. */}
      <Pressable
        onPress={() => onToggle([entry.id], !on)}
        disabled={locked}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on, disabled: locked }}
        accessibilityLabel={title}
        className="min-w-0 flex-1 flex-row items-start gap-3 py-1.5"
      >
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className="mt-0.5">
          <Checkbox checked={on} disabled={locked} />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-1.5">
            <ProviderIcon provider={entry.provider} color={muted} size={14} />
            <Text numberOfLines={1} className="min-w-0 flex-1 font-medium">{title}</Text>
          </View>
          <Text size="xs" numberOfLines={1} className="text-muted">{`${pathName(entry.workspace)} · ${formatDateTime(entry.updatedAt)}`}</Text>
          <View className="flex-row items-center gap-1.5">
            {locked ? <Tag tone="warning">{t('cleanup.active')}</Tag> : entry.archivedAt ? <Tag>{t('cleanup.archived')}</Tag> : null}
            <Text size="xs" className="tabular-nums text-muted">{formatStorageBytes(entry.bytes)}</Text>
          </View>
        </View>
      </Pressable>
    </View>
  );
});
