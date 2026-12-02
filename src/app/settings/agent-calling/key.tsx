import type { ApiKeyCreated, ApiKeySummary, ProviderDescriptor } from '@todex/protocol/v2';
import * as Clipboard from 'expo-clipboard';
import { Stack, router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Dialog } from '../../../components/dialog';
import { Field } from '../../../components/field';
import { Notice } from '../../../components/notice';
import { useNotify } from '../../../components/notify';
import { formatKeyDate, useAgentCalling } from '../../../components/settings/agent-calling';
import { BackendGate, usePanelBackend, type PanelBackend } from '../../../components/settings/backend-scope';
import { SelectMenu } from '../../../components/settings/select-menu';
import { useUnsavedGuard } from '../../../components/settings/unsaved-guard';
import { TextArea } from '../../../components/text-area';
import { Text } from '../../../components/text';
import { useT } from '../../../i18n';
import {
  APPROVALS,
  APPROVAL_LABELS,
  KEY_EXPIRY_DAYS,
  KEY_NAME_MAX,
  apiKeyForm,
  apiKeyFormErrors,
  apiKeyFormValues,
  type AgentCalling,
  type ApiKeyForm,
  type KeyExpiry,
} from '../../../session/agentCalling';
import { useStore } from '../../../session/store';
import { Button } from '@todex/beui/beui/components/button';
import { Checkbox } from '@todex/beui/beui/components/checkbox';
import { Input } from '@todex/beui/beui/components/input';

/**
 * Create or edit an API key (the desktop's `ApiKeyFormModal`): name, agent
 * scope, workspace scope, approval policy and expiry; `id` names the key to
 * edit. A created key's full secret shows here once, with copy, and lives
 * only in this screen's state: it is never stored or logged, and the screen
 * stays until "I have saved it" (the desktop's undismissable modal).
 */
export default function ApiKeyScreen() {
  const backend = usePanelBackend();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const model = useAgentCalling(backend.profile?.id);
  if (!model) {
    return (
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="p-4">
        <BackendGate backend={backend}>{null}</BackendGate>
      </ScrollView>
    );
  }
  return <ApiKeyPage key={`${backend.profile?.id ?? ''}:${id ?? ''}`} backend={backend} model={model} keyId={id} />;
}

function ApiKeyPage({ backend, model, keyId }: { backend: PanelBackend; model: AgentCalling; keyId: string | undefined }) {
  const t = useT();
  const keys = useStore(model.state, (state) => state.keys);
  const existing = keyId ? keys?.find((key) => key.id === keyId) : undefined;
  const [created, setCreated] = useState<ApiKeyCreated | null>(null);
  const title = created ? t('agentCalling.keyCreatedTitle') : keyId ? t('agentCalling.keyEditTitle') : t('agentCalling.keyCreateTitle');
  return (
    <>
      <Stack.Screen options={{ title, headerBackVisible: !created, gestureEnabled: !created }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" className="flex-1 bg-background" contentContainerClassName="gap-5 p-4">
        <BackendGate backend={backend}>
          {created ? <CreatedKey apiKey={created} />
            : keyId && !existing ? null
              : <KeyForm model={model} apiKey={existing} providers={backend.status.providers} onCreated={setCreated} />}
        </BackendGate>
      </ScrollView>
    </>
  );
}

function KeyForm({ model, apiKey, providers, onCreated }: {
  model: AgentCalling;
  apiKey: ApiKeySummary | undefined;
  providers: readonly ProviderDescriptor[];
  onCreated: (key: ApiKeyCreated) => void;
}) {
  const t = useT();
  const [initial] = useState(() => apiKeyForm(apiKey));
  const [form, setForm] = useState<ApiKeyForm>(initial);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const { dialog, leave } = useUnsavedGuard(dirty && !submitting);
  const edit = (patch: Partial<ApiKeyForm>) => setForm((current) => ({ ...current, ...patch }));
  const errors = apiKeyFormErrors(form);
  const valid = !errors.name && !errors.agents && !errors.workspaces;
  const listed = providers.filter((provider) => provider.available || form.agents.includes(provider.id));
  const expiries: { id: KeyExpiry; label: string }[] = [
    ...(apiKey?.expiresAt ? [{ id: 'keep' as const, label: t('agentCalling.keyExpiryKeep', { date: formatKeyDate(apiKey.expiresAt) }) }] : []),
    { id: 'never', label: t('agentCalling.keyExpiryNever') },
    ...KEY_EXPIRY_DAYS.map((days) => ({ id: days, label: t('agentCalling.keyExpiryDays', { count: Number(days) }) })),
  ];

  const submit = async () => {
    if (!valid || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const values = apiKeyFormValues(form);
      if (apiKey) {
        await model.updateKey(apiKey.id, values);
        leave();
      } else {
        onCreated(await model.createKey(values));
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t('agentCalling.saveFailed'));
      setSubmitting(false);
    }
  };

  const revoke = async () => {
    if (!apiKey) return;
    setRevoking(true);
    const revoked = await model.revokeKey(apiKey.id);
    setRevoking(false);
    setConfirmRevoke(false);
    if (revoked) leave();
  };

  return (
    <>
      {apiKey ? <Text size="sm" className="px-1 font-mono text-muted">{apiKey.prefix}</Text> : <Text size="sm" className="px-1 text-muted">{t('agentCalling.keyCreateHint')}</Text>}
      <Input
        label={t('agentCalling.keyName')}
        placeholder={t('agentCalling.keyNamePlaceholder')}
        value={form.name}
        onChangeText={(name) => edit({ name })}
        maxLength={KEY_NAME_MAX}
        autoFocus={!apiKey}
        disabled={submitting}
        error={form.name ? errors.name : undefined}
      />
      <Field label={t('agentCalling.keyAgents')} hint={t('agentCalling.keyAgentsGlobalHint')} error={errors.agents}>
        <View className="flex-row">
          <SelectMenu
            label={t('agentCalling.keyAgents')}
            value={form.agentMode}
            isDisabled={submitting}
            options={[{ id: 'all', label: t('agentCalling.keyAgentsAll') }, { id: 'some', label: t('agentCalling.keyAgentsSome') }]}
            onChange={(agentMode) => edit({ agentMode })}
          />
        </View>
        {form.agentMode === 'some' ? (
          <View className="gap-3 px-1 pt-1">
            {listed.map((provider) => (
              <Checkbox
                key={provider.id}
                label={provider.displayName}
                checked={form.agents.includes(provider.id)}
                disabled={submitting}
                onCheckedChange={(on) => edit({ agents: on ? [...new Set([...form.agents, provider.id])] : form.agents.filter((id) => id !== provider.id) })}
              />
            ))}
          </View>
        ) : null}
      </Field>
      <Field label={t('agentCalling.keyWorkspaces')} hint={form.workspaceMode === 'some' ? t('agentCalling.keyWorkspacesHint') : undefined} error={errors.workspaces}>
        <View className="flex-row">
          <SelectMenu
            label={t('agentCalling.keyWorkspaces')}
            value={form.workspaceMode}
            isDisabled={submitting}
            options={[{ id: 'all', label: t('agentCalling.keyWorkspacesAll') }, { id: 'some', label: t('agentCalling.keyWorkspacesSome') }]}
            onChange={(workspaceMode) => edit({ workspaceMode })}
          />
        </View>
        {form.workspaceMode === 'some' ? (
          <TextArea
            accessibilityLabel={t('agentCalling.keyWorkspacesSome')}
            value={form.workspaceText}
            onChangeText={(workspaceText) => edit({ workspaceText })}
            placeholder="/home/me/projects/app"
            autoCapitalize="none"
            autoCorrect={false}
            disabled={submitting}
            invalid={Boolean(errors.workspaces)}
            inputClassName="font-mono text-sm"
          />
        ) : null}
      </Field>
      <Field label={t('agentCalling.approval')}>
        <View className="flex-row">
          <SelectMenu
            label={t('agentCalling.approval')}
            value={form.approval}
            isDisabled={submitting}
            options={APPROVALS.map((id) => ({ id, label: t(APPROVAL_LABELS[id]) }))}
            onChange={(approval) => edit({ approval })}
          />
        </View>
      </Field>
      <Field label={t('agentCalling.keyExpiry')}>
        <View className="flex-row">
          <SelectMenu label={t('agentCalling.keyExpiry')} value={form.expiry} isDisabled={submitting} options={expiries} onChange={(expiry) => edit({ expiry })} />
        </View>
      </Field>
      {error ? <Notice status="danger" description={error} /> : null}
      <View className="flex-row justify-end gap-2">
        <Button variant="secondary" disabled={submitting} onPress={() => router.back()}>{t('common.cancel')}</Button>
        <Button disabled={!valid} loading={submitting} onPress={() => { void submit(); }}>
          {apiKey ? t('common.save') : t('agentCalling.keyCreate')}
        </Button>
      </View>
      {apiKey && apiKey.status !== 'revoked' ? (
        <View className="flex-row">
          <Button variant="destructive" disabled={submitting} onPress={() => setConfirmRevoke(true)}>{t('agentCalling.keyRevoke', { name: apiKey.name })}</Button>
        </View>
      ) : null}
      {dialog}
      <Dialog
        isOpen={confirmRevoke}
        onClose={() => { if (!revoking) setConfirmRevoke(false); }}
        title={t('agentCalling.keyRevokeTitle')}
        description={apiKey ? t('agentCalling.keyRevokeConfirm', { name: apiKey.name }) : undefined}
        actions={(
          <>
            <Button size="sm" variant="ghost" disabled={revoking} onPress={() => setConfirmRevoke(false)}>{t('common.cancel')}</Button>
            <Button size="sm" variant="destructive" loading={revoking} onPress={() => { void revoke(); }}>{t('agentCalling.keyRevokeAction')}</Button>
          </>
        )}
      />
    </>
  );
}

/** The new key, shown this once with copy; leaving needs "I have saved it". */
function CreatedKey({ apiKey }: { apiKey: ApiKeyCreated }) {
  const t = useT();
  const notify = useNotify();
  const [done, setDone] = useState(false);
  const disablePrevention = usePreventRemove(!done);
  const finish = () => {
    setDone(true);
    disablePrevention();
    router.back();
  };
  return (
    <>
      <Text className="px-1 font-medium">{apiKey.name}</Text>
      <Notice status="warning" description={t('agentCalling.keyCreatedWarning')} />
      <View className="rounded-2xl border border-border bg-surface p-3.5">
        <Text selectable className="font-mono text-sm">{apiKey.key}</Text>
      </View>
      <View className="flex-row justify-end gap-2">
        <Button
          variant="secondary"
          onPress={() => { void Clipboard.setStringAsync(apiKey.key).then(() => notify({ status: 'success', title: t('common.copied') })); }}
        >
          {t('agentCalling.keyCopy')}
        </Button>
        <Button onPress={finish}>{t('agentCalling.keyCreatedDone')}</Button>
      </View>
    </>
  );
}
