import { Redirect, Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { providerDisplayName, type ProviderKind } from '@todex/protocol/v2';
import { Button } from '@todex/beui/beui/components/button';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { ArrangeDetailSheet } from '../components/arrange/arrange-detail-sheet';
import { ArrangeList } from '../components/arrange/arrange-list';
import { ArrangeWeek, type ArrangeBoardItem } from '../components/arrange/arrange-week';
import { selectedConversation } from '../components/conversations/selection';
import { Icon } from '../components/icon';
import { useOpenTaskDraft } from '../components/kanban/task-actions';
import { useOpenDetail } from '../components/layout/use-open-detail';
import { Notice } from '../components/notice';
import { ScheduleTimeDialog } from '../components/schedule/schedule-bar';
import { BackendGate, BackendScopeRow, usePanelBackend } from '../components/settings/backend-scope';
import { Text } from '../components/text';
import { useNotify } from '../components/notify';
import { useLocale, useT } from '../i18n';
import { arrangeDurations, arrangeScheduler, conversationList, kanbanTasks, modelCatalog, taskScheduleDrafts } from '../session';
import {
  ARRANGE_DEFAULT_DURATION,
  arrangeAuto,
  arrangeDurationKey,
  arrangeEntries,
  arrangeInstant,
  arrangeMinutesOf,
  arrangeWeek,
  localTimeZone,
  useArrangeDurations,
  type ArrangeEntry,
} from '../session/arrange';
import { openChatSessions } from '../session/chat';
import { NONE_WORKSPACE_ID, type ConversationItem } from '../session/conversations';
import { kanbanTimeZoneLabel } from '../session/kanbanTasks';
import { effortLabel } from '../session/models';
import { useFeatureEnabled } from '../session/preferences';
import { conversationForScheduleConfig, resolveScheduleAgentConfig, schedulePreferenceFromCatalog } from '../session/scheduleConfig';
import { defaultScheduleTime, formatScheduleTime, supportsScheduledConversations } from '../session/schedules';
import { useStore } from '../session/store';
import { useBackendConversations } from '../session/useConversations';
import { useKanbanTasks, useWatchKanban } from '../session/useKanban';
import { workspaceDisplayName } from '../session/workspaces';

const MINUTE = 60_000;

type ArrangeTab = 'calendar' | 'list';

/**
 * The Schedule page (`ArrangePanel` on the desktop): Plan tasks placed onto
 * the next seven days as scheduled conversations (via long-press drag-and-drop
 * or tap-to-place), plus a dedicated tab listing every active/interrupted
 * scheduled conversation and pending legacy schedule.
 */
export default function ArrangeScreen() {
  useWatchKanban();
  const enabled = useFeatureEnabled('arrange');
  const t = useT();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const notify = useNotify();
  const openDetail = useOpenDetail();
  const backend = usePanelBackend();
  const backendId = backend.profile?.id ?? '';
  const openTaskDraft = useOpenTaskDraft(backendId);
  const data = useBackendConversations(backendId);
  const allTasks = useKanbanTasks(backendId);
  const backendZone = useStore(kanbanTasks.sync, (all) => (backendId ? all[backendId]?.timeZone ?? null : null));
  const selectedKey = useStore(selectedConversation);
  const openSessions = useStore(openChatSessions);
  const taskDrafts = useStore(taskScheduleDrafts.byBackend, (all) => (backendId ? all[backendId] : undefined));
  const modelPrefs = useStore(modelCatalog.prefs);
  const modelRunModes = useStore(modelCatalog.runModes);
  const liveModels = useStore(modelCatalog.live);
  const durations = useArrangeDurations();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, []);

  const zone = useMemo(() => backendZone ?? localTimeZone(), [backendZone]);
  const week = useMemo(() => arrangeWeek(zone, locale, now), [zone, locale, now]);

  const realWorkspaces = useMemo(
    () => data.workspaces.filter((workspace) => workspace.id !== NONE_WORKSPACE_ID),
    [data.workspaces],
  );
  const hasWorkspaces = realWorkspaces.length > 0;
  const workspaceIds = useMemo(() => new Set(realWorkspaces.map((workspace) => workspace.id)), [realWorkspaces]);
  const workspaceById = useMemo(() => new Map(data.workspaces.map((workspace) => [workspace.id, workspace])), [data.workspaces]);

  const workspaceName = useCallback((workspaceId: string) => {
    const workspace = workspaceById.get(workspaceId);
    if (!workspace) return '';
    return workspace.record ? workspaceDisplayName(workspace.record) : workspace.name;
  }, [workspaceById]);

  const agentName = useCallback((provider: string | undefined) => (
    provider ? backend.status.providers.find((item) => item.id === provider)?.displayName || provider : undefined
  ), [backend.status.providers]);

  // Providers list once connected; until then nothing is refused.
  const supported = backend.status.providers.length === 0
    || backend.status.providers.some((provider) => supportsScheduledConversations([provider], provider.id));

  const conversationTitle = useCallback((item: ConversationItem) => (
    item.title === null ? t('conversations.lockedTitle') : item.title || t('chat.untitledConversation')
  ), [t]);

  const activeConversationId = useMemo(() => {
    if (!backendId) return null;
    const prefix = `${backendId}:`;
    if (selectedKey?.startsWith(prefix)) return selectedKey.slice(prefix.length);
    for (let index = openSessions.length - 1; index >= 0; index -= 1) {
      const session = openSessions[index];
      if (session.backendId !== backendId) continue;
      const id = session.state.get().conversationId;
      if (id) return id;
    }
    return null;
  }, [backendId, openSessions, selectedKey]);

  const defaultConfig = useMemo(() => {
    if (!backendId) return null;
    return resolveScheduleAgentConfig({
      backendConnectionId: backendId,
      providers: backend.status.providers,
      conversations: data.conversations.map(conversationForScheduleConfig),
      activeConversationId,
      modelsOf: (provider: ProviderKind) => liveModels[`${backendId}:${provider}`]
        ?? backend.status.providers.find((item) => item.id === provider)?.models
        ?? [],
      preferenceOf: (provider: ProviderKind) => schedulePreferenceFromCatalog(
        modelPrefs[`${backendId}:${provider}`],
        modelRunModes[`${backendId}:${provider}`],
      ),
    });
  }, [activeConversationId, backend.status.providers, backendId, data.conversations, liveModels, modelPrefs, modelRunModes]);

  const defaultConfigSummary = useMemo(() => {
    if (!defaultConfig) return '';
    const descriptor = backend.status.providers.find((item) => item.id === defaultConfig.provider);
    const agent = descriptor?.displayName || providerDisplayName(defaultConfig.provider);
    const models = liveModels[`${backendId}:${defaultConfig.provider}`] ?? descriptor?.models ?? [];
    const modelLabel = defaultConfig.model
      ? models.find((item) => item.id === defaultConfig.model)?.displayName || defaultConfig.model
      : '';
    const effort = defaultConfig.reasoningEffort ? effortLabel(defaultConfig.reasoningEffort) : '';
    const mode = defaultConfig.mode === 'smart'
      ? t('chat.modeSmart')
      : defaultConfig.mode === 'plan'
        ? t('chat.modePlan')
        : '';
    return [agent, modelLabel, effort, mode].filter(Boolean).join(' · ');
  }, [backend.status.providers, backendId, defaultConfig, liveModels, t]);

  const entries = useMemo(() => arrangeEntries({
    tasks: allTasks,
    conversations: data.conversations,
    workspaceIds,
    zone,
    conversationTitle,
    defaultProvider: defaultConfig?.provider,
    drafts: taskDrafts,
  }), [allTasks, data.conversations, defaultConfig?.provider, taskDrafts, workspaceIds, zone, conversationTitle]);

  const interruptedCount = useMemo(
    () => entries.scheduled.filter((entry) => entry.interrupted).length,
    [entries.scheduled],
  );

  // Decrypt titles of scheduled conversations without an overriding Plan task title.
  useEffect(() => {
    if (!backendId) return;
    const missingIds = entries.scheduled
      .filter((entry) => entry.kind === 'conversation' && !entry.task && entry.conversation?.title === null)
      .map((entry) => entry.conversation?.id)
      .filter((id): id is string => Boolean(id));
    if (missingIds.length) conversationList.wantTitles(backendId, missingIds);
  }, [backendId, entries.scheduled]);

  const entryById = useMemo(() => new Map([...entries.waiting, ...entries.scheduled].map((entry) => [entry.id, entry])), [entries]);
  const durationOf = useCallback((entry: ArrangeEntry) => durations[arrangeDurationKey(entry)] ?? ARRANGE_DEFAULT_DURATION, [durations]);

  // Where Auto would place each waiting task (entry id -> ISO instant); null in Manual mode.
  const [tab, setTab] = useState<ArrangeTab>('calendar');
  const [draftState, setDraftState] = useState<{ backendId: string; values: Record<string, string> } | null>(null);
  const [applying, setApplying] = useState(false);
  const [pending, setPending] = useState<Record<string, { entry: ArrangeEntry; at: string }>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedState, setSelectedState] = useState<{ backendId: string; id: string } | null>(null);
  const [exactTarget, setExactTarget] = useState<{ backendId: string; entry: ArrangeEntry; initial: Date } | null>(null);
  const [detailTarget, setDetailTarget] = useState<{ backendId: string; id: string; revision: number } | null>(null);

  const draft = draftState?.backendId === backendId ? draftState.values : null;
  const selectedId = selectedState?.backendId === backendId ? selectedState.id : null;
  const exactDialog = exactTarget?.backendId === backendId ? exactTarget : null;
  const detailEntry = detailTarget?.backendId === backendId ? entryById.get(detailTarget.id) ?? null : null;
  const openEntryDetail = useCallback((entry: ArrangeEntry) => {
    if (!backendId) return;
    setDetailTarget((current) => ({ backendId, id: entry.id, revision: (current?.revision ?? 0) + 1 }));
  }, [backendId]);
  const setDraft = useCallback((values: Record<string, string> | null) => {
    setDraftState(values ? { backendId, values } : null);
  }, [backendId]);
  const setSelectedId = useCallback((id: string | null) => {
    setSelectedState(id ? { backendId, id } : null);
  }, [backendId]);
  const openExactPicker = useCallback((entry: ArrangeEntry) => {
    const parsed = entry.at ? Date.parse(entry.at) : NaN;
    const initial = Number.isFinite(parsed) && parsed > Date.now() ? new Date(parsed) : defaultScheduleTime();
    setExactTarget({ backendId, entry, initial });
  }, [backendId]);
  const drafted = entries.waiting.filter((entry) => draft?.[entry.id] && !pending[entry.id]);

  const items = useMemo<ArrangeBoardItem[]>(() => {
    const itemOf = (entry: ArrangeEntry, atIso: string | undefined, extra?: { locked?: boolean; draft?: boolean }): ArrangeBoardItem => {
      const minutes = atIso === undefined ? undefined : arrangeMinutesOf(week, atIso);
      return {
        id: entry.id,
        entry,
        title: entry.title,
        agent: agentName(entry.provider),
        detail: workspaceName(entry.workspaceId) || undefined,
        duration: durationOf(entry),
        ...(minutes !== null && minutes !== undefined ? { at: minutes } : {}),
        ...(extra?.locked ? { locked: true } : {}),
        ...(extra?.draft ? { draft: true } : {}),
      };
    };
    const list: ArrangeBoardItem[] = [];
    for (const entry of entries.scheduled) {
      const moving = pending[entry.id];
      // Interrupted conversations hold no active slot unless moving right now.
      if (entry.interrupted && !moving) continue;
      list.push(itemOf(entry, moving?.at ?? entry.at, { locked: Boolean(moving || entry.kind === 'legacy') }));
    }
    const scheduledTaskIds = new Set(entries.scheduled.map((entry) => entry.task?.id).filter((id): id is string => Boolean(id)));
    for (const { entry, at } of Object.values(pending)) {
      if (entry.kind !== 'task' || (entry.task && scheduledTaskIds.has(entry.task.id))) continue;
      list.push(itemOf(entry, at, { locked: true }));
    }
    for (const entry of entries.waiting) {
      if (pending[entry.id]) continue;
      const at = draft?.[entry.id];
      list.push(itemOf(entry, at, { draft: Boolean(at) }));
    }
    return list;
  }, [entries, pending, draft, week, durationOf, agentName, workspaceName]);

  const scheduleEntry = async (entry: ArrangeEntry, atIso: string): Promise<boolean> => {
    if (!backendId) return false;
    setPending((current) => ({ ...current, [entry.id]: { entry, at: atIso } }));
    try {
      if (entry.kind === 'task' && entry.task) {
        const result = await arrangeScheduler.scheduleTaskAt(backendId, entry.task, atIso);
        if (!result.ok) {
          if (result.error) notify({ status: 'danger', title: result.error });
          return false;
        }
        return true;
      }
      if (entry.kind === 'conversation' && entry.conversation) {
        const result = await arrangeScheduler.scheduleConversation(backendId, entry.conversation.id, new Date(atIso));
        if (!result.ok) {
          notify({ status: 'danger', title: result.error });
          return false;
        }
        return true;
      }
      return false;
    } finally {
      setPending(({ [entry.id]: _done, ...rest }) => rest);
    }
  };

  const place = async (id: string, minutes: number) => {
    const existing = items.find((item) => item.id === id);
    if (existing?.at === minutes) return;
    const entry = entryById.get(id);
    if (!entry || applying) return;
    const atIso = arrangeInstant(week, minutes);
    if (draft && entry.kind === 'task') {
      setDraft({ ...draft, [id]: atIso });
      return;
    }
    if (await scheduleEntry(entry, atIso)) {
      notify({ status: 'success', title: t('arrange.scheduled', { title: entry.title, at: formatScheduleTime(new Date(atIso)) }) });
    }
  };

  const changeMode = (mode: 'manual' | 'auto') => {
    if (applying) return;
    setSelectedId(null);
    if (mode === 'manual') {
      setDraft(null);
      return;
    }
    const booked = items.flatMap((item) => (item.at === undefined ? [] : [{ at: item.at, duration: item.duration }]));
    const waiting = entries.waiting.filter((entry) => !pending[entry.id]).map((entry) => ({ id: entry.id, duration: durationOf(entry) }));
    const placed = arrangeAuto(waiting, booked, week.earliest);
    setDraft(Object.fromEntries([...placed].map(([id, minutes]) => [id, arrangeInstant(week, minutes)])));
    if (placed.size < waiting.length) notify({ title: t('arrange.noRoom', { count: waiting.length - placed.size }) });
  };

  const applyDraft = async () => {
    if (!draft || applying) return;
    setApplying(true);
    let done = 0;
    let failed = 0;
    for (const entry of drafted) {
      const current = arrangeWeek(zone, locale);
      const earliestIso = arrangeInstant(current, current.earliest);
      const targetAt = Date.parse(draft[entry.id]) < Date.parse(earliestIso) ? earliestIso : draft[entry.id];
      if (await scheduleEntry(entry, targetAt)) done += 1;
      else failed += 1;
    }
    setApplying(false);
    setDraft(null);
    if (done) notify({ status: 'success', title: t('arrange.applied', { count: done }) });
    if (failed) notify({ status: 'danger', title: t('arrange.applyFailed', { count: failed }) });
  };

  const cancelEntry = async (entry: ArrangeEntry) => {
    if (!backendId) return;
    if (entry.kind === 'legacy' && entry.task) {
      kanbanTasks.cancelSchedule(backendId, entry.task.id);
      return;
    }
    if (!entry.conversation) return;
    setBusyId(entry.id);
    const result = await arrangeScheduler.scheduleConversation(backendId, entry.conversation.id, null);
    setBusyId(null);
    if (!result.ok) {
      notify({ status: 'danger', title: result.error });
      return;
    }
    if (!entry.interrupted) notify({ title: t('arrange.cancelled') });
  };

  const sendNowEntry = async (entry: ArrangeEntry) => {
    if (!backendId || !entry.conversation) return;
    setBusyId(entry.id);
    const result = await arrangeScheduler.sendNow(backendId, entry.conversation.id);
    setBusyId(null);
    if (!result.ok) notify({ status: 'danger', title: result.error });
  };

  const openConversation = (entry: ArrangeEntry) => {
    if (!backendId || !entry.conversation) return;
    openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: entry.conversation.id } });
  };

  if (!enabled) return <Redirect href="/" />;

  return (
    <>
      <Stack.Screen options={{ title: t('sidebar.arrange'), headerTransparent: false, headerShadowVisible: false }} />
      <View className="flex-1 bg-background">
        {backend.usable.length >= 2 && backend.profile ? (
          <View className="px-4 pt-2 pb-1">
            <BackendScopeRow backend={backend} />
          </View>
        ) : null}

        {!backend.open ? (
          <View className="px-4 pt-2">
            <BackendGate backend={backend}>{null}</BackendGate>
          </View>
        ) : !hasWorkspaces && data.loadedAt > 0 ? (
          <View className="flex-1 items-center justify-center gap-3 px-6 py-12">
            <Icon name="folder-open-outline" size={32} className="text-muted" />
            <Text size="md" className="font-semibold text-foreground">{t('kanban.noWorkspaces')}</Text>
            <Text size="sm" className="text-center text-muted">{t('kanban.noWorkspacesHint')}</Text>
          </View>
        ) : (
          <View className="flex-1 gap-2">
            <View className="gap-2 px-4 pt-2">
              <Tabs value={tab} onValueChange={(value) => setTab(value === 'list' ? 'list' : 'calendar')} variant="segment">
                <TabsList className="w-full">
                  <TabsTrigger value="calendar" className="flex-1">{t('arrange.tabCalendar')}</TabsTrigger>
                  <TabsTrigger value="list" className="flex-1">{t('arrange.tabListCount', { count: entries.scheduled.length })}</TabsTrigger>
                </TabsList>
              </Tabs>

              {tab === 'calendar' && interruptedCount > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setTab('list')}
                  className="flex-row items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 active:opacity-80"
                >
                  <Icon name="warning-outline" size={16} className="text-warning" />
                  <Text size="xs" className="flex-1 font-medium text-foreground">
                    {t('arrange.interruptedCount', { count: interruptedCount })}
                  </Text>
                  <Icon name="chevron-forward" size={14} className="text-muted" />
                </Pressable>
              ) : null}

              {!supported ? <Notice status="warning" title={t('sess.scheduleNeedsUpgrade')} /> : null}

              {drafted.length ? (
                <Notice status="accent" title={t('arrange.draft', { count: drafted.length })}>
                  <View className="flex-row flex-wrap gap-2">
                    <Button size="sm" variant="ghost" disabled={applying} onPress={() => setDraft(null)}>{t('arrange.discard')}</Button>
                    <Button size="sm" loading={applying} onPress={() => { void applyDraft(); }}>{t('arrange.apply')}</Button>
                  </View>
                </Notice>
              ) : null}
            </View>

            {tab === 'calendar' ? (
              supported ? (
                <ArrangeWeek
                  key={backendId}
                  items={items}
                  week={week}
                  mode={draft ? 'auto' : 'manual'}
                  applying={applying}
                  note={backendZone ? t('arrange.zone', { zone: kanbanTimeZoneLabel(backendZone) }) : t('arrange.zoneLocal')}
                  selectedId={selectedId}
                  onSelectId={setSelectedId}
                  onModeChange={changeMode}
                  onPlace={(id, minutes) => { void place(id, minutes); }}
                  onPickExactTime={openExactPicker}
                  onDurationChange={(entry, minutes) => arrangeDurations.set(arrangeDurationKey(entry), minutes)}
                  onSendNow={(entry) => { void sendNowEntry(entry); }}
                  onCancel={(entry) => { void cancelEntry(entry); }}
                  onOpen={openConversation}
                  bottomInset={insets.bottom}
                  onOpenDetail={openEntryDetail}
                />
              ) : null
            ) : (
              <ScrollView
                className="flex-1"
                contentContainerClassName="gap-3 px-4 pt-1"
                contentContainerStyle={{ paddingBottom: Math.max(24, insets.bottom + 16) }}
              >
                <View className="gap-1">
                  <Text size="sm" className="text-muted">{t('arrange.hintTouch')}</Text>
                  <Text size="xs" className="text-muted">
                    {t('arrange.summary', { waiting: entries.waiting.length, scheduled: entries.scheduled.length })}
                  </Text>
                  {defaultConfigSummary ? (
                    <Text size="xs" className="text-muted">
                      {t('arrange.defaultConfig', { config: defaultConfigSummary })}
                    </Text>
                  ) : null}
                </View>
                <ArrangeList
                  entries={entries.scheduled}
                  workspaceName={workspaceName}
                  agentName={agentName}
                  busyId={busyId}
                  onSendNow={(entry) => { void sendNowEntry(entry); }}
                  onReschedule={openExactPicker}
                  onCancel={(entry) => { void cancelEntry(entry); }}
                  onOpen={openConversation}
                  onSelect={openEntryDetail}
                />
              </ScrollView>
            )}
          </View>
        )}
      </View>

      {exactDialog ? (
        <ScheduleTimeDialog
          open
          mode={exactDialog.entry.kind === 'conversation' ? 'reschedule' : 'create'}
          initial={exactDialog.initial}
          timeZoneName={backendZone?.name}
          onClose={() => setExactTarget(null)}
          onConfirm={async (at) => {
            const target = exactDialog.entry;
            const ok = await scheduleEntry(target, at.toISOString());
            if (ok) notify({ status: 'success', title: t('arrange.scheduled', { title: target.title, at: formatScheduleTime(at) }) });
            return ok;
          }}
        />
      ) : null}

      <ArrangeDetailSheet
        isOpen={detailEntry !== null}
        entry={detailEntry}
        revision={detailTarget?.revision ?? 0}
        backendId={backendId}
        zone={zone}
        hasZone={backendZone !== null}
        providers={backend.status.providers}
        conversations={data.conversations}
        workspaceName={detailEntry ? workspaceName(detailEntry.workspaceId) : ''}
        defaultConfig={defaultConfig}
        duration={detailEntry ? durationOf(detailEntry) : ARRANGE_DEFAULT_DURATION}
        onChangeDuration={(minutes) => {
          if (detailEntry) arrangeDurations.set(arrangeDurationKey(detailEntry), minutes);
        }}
        onOpenConversation={(conversationId) => {
          openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId } });
        }}
        onOpenTaskChat={(task, config, prompt) => {
          openTaskDraft(task, { config, prompt });
        }}
        onCancelSchedule={cancelEntry}
        onClose={() => setDetailTarget(null)}
      />
    </>
  );
}
