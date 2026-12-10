import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { providerDisplayName, type PermissionMode, type ProviderDescriptor, type ProviderKind } from '@todex/protocol/v2';
import type { KanbanTask, KanbanTimeZone } from '@todex/protocol/todex';
import { useLocale, useT, type MessageKey } from '../../i18n';
import { arrangeScheduler, modelCatalog, taskScheduleDrafts } from '../../session';
import { ARRANGE_DURATIONS, formatArrangeDuration, type ArrangeEntry } from '../../session/arrange';
import type { ConversationItem } from '../../session/conversations';
import { kanbanTaskDraftText, kanbanTimeZoneLabel } from '../../session/kanbanTasks';
import { effortLabel, PERMISSION_MODES, permissionModes, resolveChoice, resolveRunModes } from '../../session/models';
import { resolveScheduleAgentConfig, type ScheduleAgentConfig, type ScheduleWorkMode } from '../../session/scheduleConfig';
import { defaultScheduleTime, formatScheduleTime, scheduleTimeProblem } from '../../session/schedules';
import { resolveSmartStage, SMART_EXECUTE_PERMISSION, smartWorkMode, smartWorkModeAvailable } from '../../session/smartWorkMode';
import { useStore } from '../../session/store';
import { BottomSheet, BottomSheetScrollView, BottomSheetTextInput, BottomSheetTitle } from '../bottom-sheet';
import { ModelSheet } from '../chat/model-sheet';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { Field } from '../field';
import { Icon, iconSource } from '../icon';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { ScheduleTimePicker } from '../schedule/schedule-time-picker';
import { SelectMenu, type SelectOption } from '../settings/select-menu';
import { Tag } from '../tag';
import { Text } from '../text';
import { useThemeColors } from '../use-theme-colors';

const PERMISSION_LABELS: Record<PermissionMode, MessageKey> = {
  ask: 'chat.permissionAsk',
  'accept-edits': 'chat.permissionAcceptEdits',
  auto: 'chat.permissionAuto',
  'full-access': 'chat.permissionFullAccess',
};

export type ArrangeDetailSheetProps = {
  isOpen: boolean;
  entry: ArrangeEntry | null;
  revision: number;
  backendId: string;
  zone: KanbanTimeZone;
  hasZone: boolean;
  providers: readonly ProviderDescriptor[];
  conversations: readonly ConversationItem[];
  workspaceName: string;
  defaultConfig: ScheduleAgentConfig | null;
  duration: number;
  onChangeDuration: (minutes: number) => void;
  onOpenConversation: (conversationId: string) => void;
  onOpenTaskChat: (task: KanbanTask, config: ScheduleAgentConfig, prompt: string) => void;
  onCancelSchedule: (entry: ArrangeEntry) => Promise<void>;
  onSaved?: (nextConversationId?: string) => void;
  onClose: () => void;
};

/**
 * Full schedule / task detail bottom sheet for the Schedule screen (`ArrangeDetailModal`
 * on desktop): displays and edits waiting tasks (`taskScheduleDrafts`), scheduled
 * conversations (queued message + agent/model/mode/time), interrupted schedules, and
 * legacy schedules.
 */
export function ArrangeDetailSheet({
  isOpen,
  entry,
  revision,
  ...rest
}: ArrangeDetailSheetProps) {
  return (
    <BottomSheet
      isOpen={isOpen && entry !== null}
      onOpenChange={(open) => { if (!open) rest.onClose(); }}
      snapPoints={['90%']}
      enableDynamicSizing={false}
      keyboardBehavior="extend"
      className="flex-1"
    >
      {entry ? (
        <ArrangeDetailBody
          key={`${entry.id}:${revision}`}
          entry={entry}
          {...rest}
        />
      ) : null}
    </BottomSheet>
  );
}

function seedScheduledConfig(
  backendId: string,
  conversation: ConversationItem,
  providers: readonly ProviderDescriptor[],
  conversations: readonly ConversationItem[],
): ScheduleAgentConfig {
  const provider = conversation.provider as ProviderKind;
  const resolved = resolveScheduleAgentConfig({
    backendConnectionId: backendId,
    workspaceId: conversation.workspaceId,
    providerOverride: provider,
    providers,
    conversations: conversations.map((item) => ({
      id: item.id,
      workspaceId: item.workspaceId,
      backendId: item.backendId,
      archived: Boolean(item.manifest.archivedAt),
      ephemeral: item.ephemeral,
      provider: item.provider,
      providerProfile: item.manifest.providerProfile,
      updatedAt: item.updatedAt,
    })),
    modelsOf: (id) => modelCatalog.models(backendId, id),
    preferenceOf: (id) => {
      const choice = modelCatalog.remembered(backendId, id);
      const runModes = modelCatalog.rememberedRunModes(backendId, id);
      if (!choice && !runModes) return undefined;
      return {
        ...(choice?.model ? { lastModel: choice.model } : {}),
        reasoningByModel: choice?.model ? { [choice.model]: choice.reasoningEffort || null } : {},
        ...(runModes?.permissionMode ? { lastPermissionMode: runModes.permissionMode } : {}),
        ...(runModes?.workMode ? { lastWorkMode: runModes.workMode } : {}),
      };
    },
  });
  const isSmart = smartWorkMode.phase(backendId, conversation.id) !== null;
  if (resolved) {
    return {
      ...resolved,
      ...(conversation.manifest.providerProfile ? { providerProfile: conversation.manifest.providerProfile } : {}),
      ...(isSmart ? { mode: 'smart' } : {}),
    };
  }
  const rememberedChoice = modelCatalog.remembered(backendId, provider);
  const rememberedModes = modelCatalog.rememberedRunModes(backendId, provider);
  return {
    provider,
    ...(conversation.manifest.providerProfile ? { providerProfile: conversation.manifest.providerProfile } : {}),
    ...(rememberedChoice?.model ? { model: rememberedChoice.model } : {}),
    reasoningEffort: rememberedChoice?.reasoningEffort || null,
    ...(rememberedModes?.permissionMode ? { permissionMode: rememberedModes.permissionMode } : {}),
    mode: isSmart ? 'smart' : (rememberedModes?.workMode ?? 'implement'),
  };
}

function ArrangeDetailBody({
  entry,
  backendId,
  zone,
  hasZone,
  providers,
  conversations,
  workspaceName,
  defaultConfig,
  duration,
  onChangeDuration,
  onOpenConversation,
  onOpenTaskChat,
  onCancelSchedule,
  onSaved,
  onClose,
}: Omit<ArrangeDetailSheetProps, 'isOpen' | 'entry' | 'revision'> & { entry: ArrangeEntry }) {
  const t = useT();
  const locale = useLocale();
  const notify = useNotify();
  const [muted] = useThemeColors(['muted']);
  const liveCatalog = useStore(modelCatalog.live);
  const smartConfig = useStore(smartWorkMode.config);

  const isScheduledConv = entry.kind === 'conversation' && Boolean(entry.conversation);
  const isLegacy = entry.kind === 'legacy';
  const conv = entry.conversation;
  const savedDraft = entry.kind === 'task' && entry.task ? taskScheduleDrafts.get(backendId, entry.task.id) : undefined;

  const schedulableProviders = useMemo(
    () => providers.filter((item) => item.available && item.capabilities.scheduledConversations === true),
    [providers],
  );
  const fallbackProviders = useMemo(
    () => (schedulableProviders.length > 0 ? schedulableProviders : providers.filter((item) => item.available)),
    [providers, schedulableProviders],
  );

  const initialSeedConfig = useMemo((): {
    provider: ProviderKind | '';
    providerProfile?: string;
    model?: string;
    reasoningEffort: string | null;
    permissionMode?: PermissionMode;
    mode: ScheduleWorkMode;
  } => {
    if (conv) {
      const seeded = seedScheduledConfig(backendId, conv, providers, conversations);
      return { ...seeded, reasoningEffort: seeded.reasoningEffort ?? null };
    }
    if (savedDraft) {
      return { ...savedDraft.config, reasoningEffort: savedDraft.config.reasoningEffort ?? null };
    }
    if (defaultConfig) {
      return { ...defaultConfig, reasoningEffort: defaultConfig.reasoningEffort ?? null };
    }
    return {
      provider: fallbackProviders[0]?.id ?? '',
      reasoningEffort: null,
      mode: 'implement',
    };
  }, [backendId, conv, conversations, defaultConfig, fallbackProviders, providers, savedDraft]);

  const [selectedProvider, setSelectedProvider] = useState<ProviderKind | ''>(initialSeedConfig.provider);
  const [selectedProfile, setSelectedProfile] = useState<string | undefined>(initialSeedConfig.providerProfile);
  const [selectedModel, setSelectedModel] = useState<string>(initialSeedConfig.model ?? '');
  const [selectedEffort, setSelectedEffort] = useState<string | null>(initialSeedConfig.reasoningEffort);
  const [selectedPermission, setSelectedPermission] = useState<PermissionMode | undefined>(initialSeedConfig.permissionMode);
  const [selectedMode, setSelectedMode] = useState<ScheduleWorkMode>(initialSeedConfig.mode);
  const [modelOpen, setModelOpen] = useState(false);

  const [prompt, setPrompt] = useState<string>(() => {
    if (entry.kind === 'task') return savedDraft?.prompt ?? (entry.task ? kanbanTaskDraftText(entry.task) : '');
    if (isLegacy) return entry.task?.schedule?.text ?? '';
    return '';
  });
  const [loadingQueue, setLoadingQueue] = useState<boolean>(isScheduledConv);
  const [queueError, setQueueError] = useState('');
  const [queueCount, setQueueCount] = useState(0);
  const [hasExtras, setHasExtras] = useState(false);
  const [hasHistory, setHasHistory] = useState<boolean>(() => (
    conv ? (conv.status === 'running' || conv.status === 'waiting_permission') : false
  ));
  const [saving, setSaving] = useState(false);
  const [timeError, setTimeError] = useState('');
  const [scheduledAt, setScheduledAt] = useState<Date>(() => {
    const parsed = entry.at ? Date.parse(entry.at) : NaN;
    if (Number.isFinite(parsed) && parsed > Date.now() && !entry.interrupted) return new Date(parsed);
    return defaultScheduleTime();
  });

  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const convId = conv?.id ?? '';
  useEffect(() => {
    if (!isScheduledConv || !convId) return;
    let cancelled = false;
    setLoadingQueue(true);
    setQueueError('');
    void arrangeScheduler.loadScheduledQueue(backendId, convId).then((res) => {
      if (cancelled || !mounted.current) return;
      if (!res.ok) {
        setQueueError(res.error);
        setLoadingQueue(false);
        return;
      }
      const first = res.queue.items[0];
      setPrompt(first ? first.text : '');
      setQueueCount(res.queue.items.length);
      setHasExtras(Boolean(first && (first.contentCount > 0 || first.skills.length > 0)));
      setHasHistory(res.hasHistory);
      setLoadingQueue(false);
    });
    return () => { cancelled = true; };
  }, [backendId, convId, isScheduledConv]);

  const providerDescriptor = useMemo(
    () => providers.find((item) => item.id === selectedProvider),
    [providers, selectedProvider],
  );
  const providerModels = useMemo(() => {
    if (!selectedProvider) return [];
    const key = `${backendId}:${selectedProvider}`;
    const live = liveCatalog[key];
    return live?.length ? live : providerDescriptor?.models ?? [];
  }, [backendId, liveCatalog, providerDescriptor?.models, selectedProvider]);

  const permissionConfig = providerDescriptor?.capabilities.permissionConfig;
  const allowedPermissions = useMemo(
    () => permissionModes(permissionConfig),
    [permissionConfig],
  );
  const smartAvailable = Boolean(selectedProvider && smartWorkModeAvailable(selectedProvider, permissionConfig));
  const effectiveMode: ScheduleWorkMode = selectedMode === 'smart' && smartAvailable
    ? 'smart'
    : selectedMode === 'plan' && permissionConfig?.supportsPlan
      ? 'plan'
      : 'implement';

  const smartPlanStage = effectiveMode === 'smart'
    ? resolveSmartStage(smartConfig.plan, providerModels)
    : null;

  const modelChoice = useMemo(
    () => resolveChoice(providerModels, selectedModel ? { model: selectedModel, reasoningEffort: selectedEffort ?? '' } : undefined),
    [providerModels, selectedEffort, selectedModel],
  );
  const resolvedModel = smartPlanStage ? smartPlanStage.model : modelChoice.model;
  const currentModelDescriptor = useMemo(
    () => providerModels.find((item) => item.id === resolvedModel),
    [providerModels, resolvedModel],
  );
  const supportedReasoningEfforts = currentModelDescriptor?.supportedReasoningEfforts ?? [];
  const displayedReasoningEffort = smartPlanStage
    ? smartPlanStage.reasoningEffort
    : supportedReasoningEfforts.length === 0
      ? null
      : (selectedEffort && supportedReasoningEfforts.includes(selectedEffort) ? selectedEffort : null)
        ?? currentModelDescriptor?.defaultReasoningEffort
        ?? (supportedReasoningEfforts.includes('medium') ? 'medium' : supportedReasoningEfforts[0])
        ?? null;

  const effectivePermission: PermissionMode | undefined = effectiveMode === 'smart'
    ? SMART_EXECUTE_PERMISSION
    : selectedPermission && allowedPermissions.includes(selectedPermission)
      ? selectedPermission
      : resolveRunModes(permissionConfig, undefined).permissionMode ?? undefined;

  const agentOptions = useMemo((): SelectOption<string>[] => {
    const map = new Map<string, ProviderDescriptor>();
    for (const item of fallbackProviders) map.set(item.id, item);
    if (selectedProvider && !map.has(selectedProvider)) {
      const current = providers.find((item) => item.id === selectedProvider);
      if (current) map.set(current.id, current);
    }
    return [...map.values()].map((item) => ({
      id: item.id,
      label: item.displayName || providerDisplayName(item.id),
    }));
  }, [fallbackProviders, providers, selectedProvider]);

  const modeOptions = useMemo((): SelectOption<ScheduleWorkMode>[] => {
    const list: SelectOption<ScheduleWorkMode>[] = [{ id: 'implement', label: t('chat.modeImplement') }];
    if (permissionConfig?.supportsPlan) list.push({ id: 'plan', label: t('chat.modePlan') });
    if (smartAvailable) list.push({ id: 'smart', label: t('chat.modeSmart') });
    return list;
  }, [permissionConfig?.supportsPlan, smartAvailable, t]);

  const permissionOptions = useMemo(
    (): SelectOption<PermissionMode>[] => PERMISSION_MODES
      .filter((mode) => allowedPermissions.includes(mode))
      .map((mode) => ({ id: mode, label: t(PERMISSION_LABELS[mode]) })),
    [allowedPermissions, t],
  );

  const handleSelectProvider = (nextId: string) => {
    const nextProvider = nextId as ProviderKind;
    if (nextProvider === selectedProvider) return;
    setSelectedProvider(nextProvider);
    const descriptor = providers.find((item) => item.id === nextProvider);
    const models = modelCatalog.models(backendId, nextProvider);
    const rememberedChoice = modelCatalog.remembered(backendId, nextProvider);
    const rememberedModes = modelCatalog.rememberedRunModes(backendId, nextProvider);
    const choice = resolveChoice(models, rememberedChoice);
    const runModes = resolveRunModes(descriptor?.capabilities.permissionConfig, rememberedModes);
    setSelectedProfile(descriptor?.profiles[0]);
    setSelectedModel(choice.model);
    setSelectedEffort(choice.reasoningEffort || null);
    setSelectedPermission(runModes.permissionMode ?? undefined);
    setSelectedMode(runModes.workMode);
  };

  const buildConfig = (): ScheduleAgentConfig | null => {
    if (!selectedProvider) return null;
    return {
      provider: selectedProvider,
      ...(selectedProfile ? { providerProfile: selectedProfile } : {}),
      ...(resolvedModel ? { model: resolvedModel } : {}),
      reasoningEffort: displayedReasoningEffort ?? null,
      ...(effectivePermission ? { permissionMode: effectivePermission } : {}),
      mode: effectiveMode,
    };
  };

  const switchingScheduledAgent = Boolean(isScheduledConv && conv && selectedProvider && selectedProvider !== conv.provider);

  const handleOpenChat = () => {
    if (isScheduledConv && conv) {
      onClose();
      onOpenConversation(conv.id);
      return;
    }
    if (entry.kind === 'task' && entry.task) {
      const cfg = buildConfig();
      if (!cfg) return;
      const draftPrompt = prompt.trim() ? prompt : kanbanTaskDraftText(entry.task);
      onClose();
      onOpenTaskChat(entry.task, cfg, draftPrompt);
    }
  };

  const handleSave = async () => {
    if (saving || isLegacy) return;
    const cfg = buildConfig();
    if (!cfg || !prompt.trim()) return;

    if (entry.kind === 'task' && entry.task) {
      taskScheduleDrafts.set(backendId, entry.task.id, { config: cfg, prompt: prompt.trim() });
      notify({ status: 'success', title: t('arrange.detail.draftSaved', { title: entry.title }) });
      onSaved?.();
      onClose();
      return;
    }

    if (isScheduledConv && conv) {
      const problem = scheduleTimeProblem(scheduledAt);
      if (problem) {
        setTimeError(t(problem === 'past' ? 'kanban.schedulePast' : 'schedule.tooFar'));
        return;
      }
      setSaving(true);
      const res = await arrangeScheduler.updateScheduledConversation(backendId, conv.id, {
        ...cfg,
        prompt: prompt.trim(),
        at: scheduledAt.toISOString(),
        taskId: entry.task?.id,
      });
      if (!mounted.current) return;
      setSaving(false);
      if (res.ok) {
        notify({ status: 'success', title: t('arrange.detail.saved', { title: entry.title }) });
        onSaved?.(res.conversationId);
        onClose();
      } else {
        notify({ status: 'danger', title: t('arrange.detail.saveFailed'), description: res.error });
      }
    }
  };

  const handleSendNow = async () => {
    if (!conv || saving) return;
    setSaving(true);
    const res = await arrangeScheduler.sendNow(backendId, conv.id);
    if (!mounted.current) return;
    setSaving(false);
    if (res.ok) onClose();
    else notify({ status: 'danger', title: res.error });
  };

  const handleCancel = async () => {
    if (saving) return;
    setSaving(true);
    await onCancelSchedule(entry);
    if (!mounted.current) return;
    setSaving(false);
    onClose();
  };

  const statusTag = (() => {
    if (isLegacy) return <Tag tone="default">{t('arrange.detail.statusLegacy')}</Tag>;
    if (entry.interrupted) return <Tag tone="danger">{t('arrange.detail.statusInterrupted')}</Tag>;
    if (isScheduledConv) return <Tag tone="success">{t('arrange.detail.statusScheduled')}</Tag>;
    if (entry.isDraft) return <Tag tone="accent">{t('arrange.detail.statusDraft')}</Tag>;
    return <Tag tone="accent">{t('arrange.detail.statusWaiting')}</Tag>;
  })();

  const modelLabel = currentModelDescriptor?.displayName || resolvedModel || t('kanban.scheduleModelDefault');
  const effortSuffix = displayedReasoningEffort ? ` · ${effortLabel(displayedReasoningEffort)}` : '';

  const promptHint = loadingQueue
    ? t('arrange.detail.loadingQueue')
    : isScheduledConv && queueCount > 1
      ? t('arrange.detail.queueCountNote', { count: queueCount })
      : isScheduledConv && queueCount === 0
        ? t('arrange.detail.emptyQueueHint')
        : entry.kind === 'task'
          ? t('arrange.detail.draftNote')
          : undefined;

  return (
    <View className="flex-1 gap-3">
      <View className="gap-1.5">
        <BottomSheetTitle numberOfLines={2}>{entry.title}</BottomSheetTitle>
        <View className="flex-row flex-wrap items-center gap-2">
          {workspaceName ? (
            <View className="flex-row items-center gap-1 rounded-md border border-border px-2 py-0.5">
              <Icon name="folder-outline" size={12} color={muted} />
              <Text size="xs" className="text-muted" numberOfLines={1}>{workspaceName}</Text>
            </View>
          ) : null}
          {statusTag}
          {entry.at && !entry.interrupted && Number.isFinite(Date.parse(entry.at)) ? (
            <Text size="xs" className="text-muted tabular-nums">{formatScheduleTime(new Date(entry.at))}</Text>
          ) : null}
        </View>
      </View>

      <BottomSheetScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 16, paddingTop: 4, paddingBottom: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        {isLegacy ? (
          <Notice status="default" description={t('arrange.detail.legacyNotice')} />
        ) : (
          <>
            <Field
              label={t('arrange.board.time')}
              error={timeError}
              hint={isScheduledConv ? (hasZone ? t('kanban.scheduleZone', { zone: kanbanTimeZoneLabel(zone) }) : t('kanban.scheduleZoneUnknown')) : undefined}
            >
              {isScheduledConv ? (
                <ScheduleTimePicker
                  value={scheduledAt}
                  onChange={(next) => {
                    setScheduledAt(next);
                    setTimeError('');
                  }}
                  timeZoneName={zone.name || undefined}
                />
              ) : (
                <View className="rounded-xl border border-border bg-surface/60 px-3 py-2.5">
                  <Text size="sm" className="text-muted">{t('arrange.board.notScheduled')}</Text>
                </View>
              )}
            </Field>

            <Field label={t('arrange.duration')}>
              <View className="flex-row flex-wrap gap-2">
                {ARRANGE_DURATIONS.map((minutes) => (
                  <Button
                    key={minutes}
                    size="sm"
                    variant={duration === minutes ? 'primary' : 'outline'}
                    onPress={() => onChangeDuration(minutes)}
                  >
                    {formatArrangeDuration(minutes, locale)}
                  </Button>
                ))}
              </View>
            </Field>

            <Field
              label={t('kanban.scheduleAgent')}
              hint={hasHistory ? t('arrange.detail.agentLocked') : undefined}
            >
              <SelectMenu
                label={t('kanban.scheduleAgent')}
                value={selectedProvider}
                options={agentOptions}
                isDisabled={hasHistory || saving || agentOptions.length === 0}
                onChange={handleSelectProvider}
              />
            </Field>

            {permissionOptions.length > 0 || effectiveMode === 'smart' ? (
              <Field
                label={t('kanban.schedulePermission')}
                hint={effectiveMode === 'smart' ? t('chat.smartPermissionHint') : undefined}
              >
                {effectiveMode === 'smart' ? (
                  <View className="rounded-xl border border-border bg-surface/60 px-3 py-2.5">
                    <Text size="sm" className="text-foreground">{t(PERMISSION_LABELS.auto)}</Text>
                  </View>
                ) : (
                  <SelectMenu
                    label={t('kanban.schedulePermission')}
                    value={effectivePermission ?? permissionOptions[0].id}
                    options={permissionOptions}
                    isDisabled={saving}
                    onChange={(value) => setSelectedPermission(value)}
                  />
                )}
              </Field>
            ) : null}

            {modeOptions.length > 1 ? (
              <Field label={t('arrange.detail.workMode')}>
                <SelectMenu
                  label={t('arrange.detail.workMode')}
                  value={effectiveMode}
                  options={modeOptions}
                  isDisabled={saving}
                  onChange={(value) => setSelectedMode(value)}
                />
              </Field>
            ) : null}

            <Field
              label={t('kanban.scheduleModel')}
              hint={effectiveMode === 'smart' ? t('chat.smartModelHint') : undefined}
            >
              {effectiveMode === 'smart' ? (
                <View className="flex-row items-center gap-2 rounded-xl border border-border bg-surface/60 px-3 py-2.5">
                  <ProviderIcon provider={selectedProvider} color={muted} size={16} />
                  <Text size="sm" className="flex-1 text-foreground" numberOfLines={1}>
                    {smartPlanStage?.model ? `${modelLabel}${effortSuffix}` : t('chat.modeSmart')}
                  </Text>
                </View>
              ) : providerModels.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('kanban.scheduleModel')}
                  disabled={saving}
                  onPress={() => setModelOpen(true)}
                  className="flex-row items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 active:opacity-80"
                >
                  <ProviderIcon provider={selectedProvider} color={muted} size={16} />
                  <Text size="sm" className="flex-1 text-foreground" numberOfLines={1}>
                    {`${modelLabel}${effortSuffix}`}
                  </Text>
                  <Icon name="chevron-down" size={16} color={muted} />
                </Pressable>
              ) : (
                <View className="rounded-xl border border-border bg-surface/60 px-3 py-2.5">
                  <Text size="sm" className="text-muted">{t('kanban.scheduleModelDefault')}</Text>
                </View>
              )}
            </Field>

            <Field label={t('arrange.detail.prompt')} hint={promptHint}>
              <BottomSheetTextInput
                multiline
                value={prompt}
                onChangeText={setPrompt}
                editable={!loadingQueue && !saving && !queueError}
                placeholder={loadingQueue ? t('arrange.detail.loadingQueue') : t('arrange.detail.promptPlaceholder')}
                accessibilityLabel={t('arrange.detail.prompt')}
                textAlignVertical="top"
                className="min-h-[112px] py-2.5"
              />
            </Field>

            {hasExtras ? (
              <Text size="xs" className={switchingScheduledAgent ? 'text-destructive' : 'text-muted'}>
                {t('arrange.detail.hasAttachments')}
              </Text>
            ) : null}

            {queueError ? <Notice status="warning" description={queueError} /> : null}
          </>
        )}
      </BottomSheetScrollView>

      <View className="gap-2 border-t border-border/60 pt-3">
        {isLegacy ? (
          <View className="flex-row items-center justify-end gap-2">
            <Button
              variant="ghost"
              labelClassName="text-destructive"
              disabled={saving}
              onPress={() => { void handleCancel(); }}
            >
              {t('schedule.cancel')}
            </Button>
            <Button variant="secondary" disabled={saving} onPress={onClose}>
              {t('common.close')}
            </Button>
          </View>
        ) : (
          <>
            <View className="flex-row flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                startIcon={iconSource('open-outline')}
                disabled={saving}
                onPress={handleOpenChat}
              >
                {t('arrange.open')}
              </Button>
              {isScheduledConv && !entry.interrupted ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={saving || loadingQueue || queueCount === 0}
                  onPress={() => { void handleSendNow(); }}
                >
                  {t('schedule.sendNow')}
                </Button>
              ) : null}
              {isScheduledConv ? (
                <Button
                  size="sm"
                  variant="ghost"
                  labelClassName="text-destructive"
                  disabled={saving}
                  onPress={() => { void handleCancel(); }}
                >
                  {t('schedule.cancel')}
                </Button>
              ) : null}
            </View>
            <View className="flex-row items-center justify-end gap-2">
              <Button variant="secondary" disabled={saving} onPress={onClose}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="primary"
                loading={saving}
                disabled={saving || loadingQueue || Boolean(queueError) || !selectedProvider || !prompt.trim()}
                onPress={() => { void handleSave(); }}
              >
                {t('common.save')}
              </Button>
            </View>
          </>
        )}
      </View>

      {providerModels.length > 0 && selectedProvider ? (
        <ModelSheet
          isOpen={modelOpen}
          onOpenChange={setModelOpen}
          models={providerModels}
          provider={selectedProvider}
          choice={{ model: resolvedModel, reasoningEffort: displayedReasoningEffort ?? '' }}
          onChange={(choice) => {
            setSelectedModel(choice.model);
            setSelectedEffort(choice.reasoningEffort || null);
          }}
        />
      ) : null}
    </View>
  );
}
