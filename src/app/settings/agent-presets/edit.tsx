import { AGENT_PRESET_LIMITS, providerDisplayName, type AgentPreset, type ProviderDescriptor, type ProviderKind } from '@todex/protocol/v2';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Dialog } from '../../../components/dialog';
import { Field } from '../../../components/field';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import { Notice } from '../../../components/notice';
import { useNotify } from '../../../components/notify';
import { AgentPresetBadge } from '../../../components/settings/agent-preset-badge';
import { BackendGate, usePanelBackend, type PanelBackend } from '../../../components/settings/backend-scope';
import { SelectMenu, type SelectOption } from '../../../components/settings/select-menu';
import { useUnsavedGuard } from '../../../components/settings/unsaved-guard';
import { Spinner } from '../../../components/spinner';
import { Text } from '../../../components/text';
import { TextArea } from '../../../components/text-area';
import { useT } from '../../../i18n';
import { modelCatalog } from '../../../session';
import {
  StaleAgentPresetError,
  agentPresetErrorMessage,
  agentPresetsFor,
  presetInput,
  presetNameError,
  systemPromptTooLong,
  type AgentPresets,
  type PresetForm,
} from '../../../session/agentPresets';
import { effortLabel } from '../../../session/models';
import { useStore } from '../../../session/store';
import { Button } from '@todex/beui/beui/components/button';
import { Input } from '@todex/beui/beui/components/input';

/** The select key of "left to the caller". */
const CALLER = '__caller__' as const;
/** Agents that take a true system prompt; the others get it as an instruction block in the first message. */
const NATIVE_SYSTEM_PROMPT: readonly ProviderKind[] = ['claude-code', 'codex'];

/**
 * Creates (no `id`) or edits an Agent preset (the desktop's
 * `AgentPresetEditor`): name, description and system prompt, then the agent,
 * model and effort, each locked when set and left to the calling agent when
 * empty. Edits leave the preset's avatar as it is; an edit also deletes.
 */
export default function AgentPresetEditScreen() {
  const t = useT();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const backend = usePanelBackend();
  return (
    <>
      <Stack.Screen options={{ title: id ? t('agentPresets.editTitle') : t('agentPresets.createTitle') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <BackendGate backend={backend}>
          {backend.profile ? <EditorLoader key={backend.profile.id} backendId={backend.profile.id} backend={backend} id={id} /> : null}
        </BackendGate>
      </ScrollView>
    </>
  );
}

function EditorLoader({ backendId, backend, id }: { backendId: string; backend: PanelBackend; id: string | undefined }) {
  const t = useT();
  const store = agentPresetsFor(backendId, backend.api);
  const { presets, loadError } = useStore(store.state);
  const loaded = presets !== undefined;
  // Opened before the list was read (a restored screen): read it here.
  useEffect(() => {
    if (!loaded) void store.refresh();
  }, [store, loaded]);

  if (presets === null) return <Notice status="warning" description={t('agentPresets.unsupported')} />;
  if (presets === undefined) {
    return loadError !== null
      ? <Notice status="danger" title={t('agentPresets.readFailed')} description={loadError || undefined} />
      : <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={t('agentPresets.loading')} /></View>;
  }
  const preset = id ? presets.find((item) => item.id === id) : undefined;
  if (id && !preset) return <Notice status="warning" description={t('agentPresets.readFailed')} />;
  return <PresetEditor store={store} preset={preset} presets={presets} backendId={backendId} providers={backend.status.providers} />;
}

const formOf = (preset: AgentPreset | undefined): PresetForm => ({
  name: preset?.name ?? '',
  description: preset?.description ?? '',
  systemPrompt: preset?.systemPrompt ?? '',
  agent: preset?.agent ?? null,
  model: preset?.model ?? null,
  reasoningEffort: preset?.reasoningEffort ?? null,
});

const sameForm = (a: PresetForm, b: PresetForm) => a.name === b.name && a.description === b.description && a.systemPrompt === b.systemPrompt
  && a.agent === b.agent && a.model === b.model && a.reasoningEffort === b.reasoningEffort;

function PresetEditor({ store, preset, presets, backendId, providers }: {
  store: AgentPresets;
  preset: AgentPreset | undefined;
  presets: AgentPreset[];
  backendId: string;
  providers: readonly ProviderDescriptor[];
}) {
  const t = useT();
  const notify = useNotify();
  const [initial] = useState(() => formOf(preset));
  const [form, setForm] = useState(initial);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { dialog, leave } = useUnsavedGuard(!sameForm(form, initial) && !submitting);
  useStore(modelCatalog.live);

  const update = (patch: Partial<PresetForm>) => setForm((current) => ({ ...current, ...patch }));
  const nameError = presetNameError(form.name, presets, preset?.id);
  const promptTooLong = systemPromptTooLong(form.systemPrompt);
  const valid = !nameError && !promptTooLong && form.description.length <= AGENT_PRESET_LIMITS.descriptionMaxChars;

  // Available agents, plus a locked one the backend no longer offers so it stays shown.
  const agentOptions: SelectOption<ProviderKind | typeof CALLER>[] = [
    { id: CALLER, label: t('agentPresets.caller') },
    ...providers.filter((item) => item.available || item.id === form.agent).map((item) => ({ id: item.id, label: item.displayName || providerDisplayName(item.id) })),
    ...(form.agent && !providers.some((item) => item.id === form.agent) ? [{ id: form.agent, label: providerDisplayName(form.agent) }] : []),
  ];
  const models = form.agent ? modelCatalog.models(backendId, form.agent) : [];
  const modelOptions = [
    { id: CALLER, label: form.agent ? t('agentPresets.modelUnset') : t('agentPresets.modelNeedsAgent') },
    ...models.map((item) => ({ id: item.id, label: item.displayName || item.id })),
    ...(form.model && !models.some((item) => item.id === form.model) ? [{ id: form.model, label: form.model }] : []),
  ];
  const efforts = models.find((item) => item.id === form.model)?.supportedReasoningEfforts ?? [];
  const effortOptions = [
    { id: CALLER, label: t('agentPresets.effortUnset') },
    ...efforts.map((effort) => ({ id: effort, label: effortLabel(effort) })),
    ...(form.reasoningEffort && !efforts.includes(form.reasoningEffort) ? [{ id: form.reasoningEffort, label: effortLabel(form.reasoningEffort) }] : []),
  ];

  const submit = async () => {
    if (!valid || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      if (preset) {
        // The latest read: a conflict reloads it, and the avatar goes back as stored.
        const latest = store.state.get().presets?.find((item) => item.id === preset.id) ?? preset;
        await store.update(preset.id, presetInput(form, latest));
      } else {
        await store.create(presetInput(form, undefined));
      }
      leave();
    } catch (failure) {
      setError(failure instanceof StaleAgentPresetError ? t('agentPresets.staleRevision') : agentPresetErrorMessage(failure) ?? t('agentPresets.saveFailed'));
      setSubmitting(false);
    }
  };

  const remove = async () => {
    if (!preset) return;
    setConfirmDelete(false);
    setSubmitting(true);
    try {
      await store.remove(preset.id);
      leave();
    } catch (failure) {
      notify({ status: 'danger', title: t('agentPresets.deleteFailed'), description: agentPresetErrorMessage(failure) });
      setSubmitting(false);
    }
  };

  return (
    <View className="gap-5">
      <Text size="sm" className="px-1 text-muted">{t('agentPresets.formHint')}</Text>
      <View className="flex-row items-center gap-3">
        <AgentPresetBadge preset={{ id: preset?.id ?? `new-${presets.length}`, avatar: preset?.avatar ?? null, name: form.name }} size={40} />
        <View className="flex-1">
          <Field label={t('agentPresets.name')} error={form.name && nameError ? t(nameError, { max: AGENT_PRESET_LIMITS.nameMaxChars }) : undefined} isRequired>
            <Input
              value={form.name}
              onChangeText={(name) => update({ name })}
              placeholder={t('agentPresets.namePlaceholder')}
              accessibilityLabel={t('agentPresets.name')}
              maxLength={AGENT_PRESET_LIMITS.nameMaxChars + 20}
              autoFocus={!preset}
              disabled={submitting}
            />
          </Field>
        </View>
      </View>
      <Field label={t('agentPresets.descriptionLabel')} hint={t('agentPresets.descriptionHint')}>
        <TextArea
          className="min-h-20"
          value={form.description}
          onChangeText={(description) => update({ description })}
          placeholder={t('agentPresets.descriptionPlaceholder')}
          accessibilityLabel={t('agentPresets.descriptionLabel')}
          maxLength={AGENT_PRESET_LIMITS.descriptionMaxChars}
          disabled={submitting}
        />
      </Field>
      <Field label={t('agentPresets.systemPrompt')} hint={promptTooLong ? undefined : t('agentPresets.systemPromptHint')} error={promptTooLong ? t('agentPresets.systemPromptTooLong') : undefined}>
        <TextArea
          className="h-60"
          value={form.systemPrompt}
          onChangeText={(systemPrompt) => update({ systemPrompt })}
          placeholder={t('agentPresets.systemPromptPlaceholder')}
          accessibilityLabel={t('agentPresets.systemPrompt')}
          invalid={promptTooLong}
          autoCapitalize="none"
          disabled={submitting}
        />
      </Field>
      <ListGroup>
        <ListGroupItem
          title={t('agentPresets.agent')}
          wrapSuffix
          suffix={(
            <SelectMenu
              label={t('agentPresets.agent')}
              value={form.agent ?? CALLER}
              options={agentOptions}
              isDisabled={submitting}
              onChange={(next) => update({ agent: next === CALLER ? null : next, model: null, reasoningEffort: null })}
            />
          )}
        />
        <ListGroupItem
          title={t('agentPresets.colModel')}
          wrapSuffix
          suffix={(
            <SelectMenu
              label={t('agentPresets.colModel')}
              value={form.model ?? CALLER}
              options={modelOptions}
              isDisabled={submitting || !form.agent}
              onChange={(next) => update({ model: next === CALLER ? null : next, reasoningEffort: null })}
            />
          )}
        />
        {form.model ? (
          <ListGroupItem
            title={t('chat.effortTitle')}
            wrapSuffix
            suffix={(
              <SelectMenu
                label={t('chat.effortTitle')}
                value={form.reasoningEffort ?? CALLER}
                options={effortOptions}
                isDisabled={submitting}
                onChange={(next) => update({ reasoningEffort: next === CALLER ? null : next })}
              />
            )}
          />
        ) : null}
      </ListGroup>
      <Text size="sm" className="px-1 text-muted">{t('agentPresets.lockedHint')}</Text>
      {!form.agent || !NATIVE_SYSTEM_PROMPT.includes(form.agent) ? (
        <Text size="xs" className="px-1 text-muted">{t('agentPresets.promptDelivery')}</Text>
      ) : null}
      {error ? <Notice status="danger" description={error} /> : null}
      <View className="flex-row flex-wrap gap-2">
        <Button disabled={!valid || submitting} onPress={() => { void submit(); }}>{preset ? t('common.save') : t('agentPresets.create')}</Button>
        <Button variant="secondary" disabled={submitting} onPress={() => { if (router.canGoBack()) router.back(); }}>{t('common.cancel')}</Button>
        {preset ? (
          <Button variant="outline" className="ml-auto" labelClassName="text-destructive" disabled={submitting} onPress={() => setConfirmDelete(true)}>{t('common.delete')}</Button>
        ) : null}
      </View>
      {dialog}
      <Dialog
        isOpen={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={t('agentPresets.deleteTitle')}
        description={t('agentPresets.deleteConfirm', { name: preset?.name ?? '' })}
        actions={(
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirmDelete(false)}>{t('common.cancel')}</Button>
            <Button variant="destructive" size="sm" onPress={() => { void remove(); }}>{t('common.delete')}</Button>
          </>
        )}
      />
    </View>
  );
}
