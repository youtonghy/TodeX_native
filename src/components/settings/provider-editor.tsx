import type { AgentProviderInput, ManagedProviderAgent } from '@todex/protocol/v2';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import {
  DSH_API_KINDS,
  DSH_DEEPSEEK_ROUTE,
  MASKED_SECRET,
  apiKindOptions,
  buildSettingsConfig,
  claudeUnmanagedKeys,
  emptyModelEntry,
  initialFormValues,
  isAdditiveAgent,
  parseSettingsConfig,
  providerInput,
  shownSecret,
  storedModelEntries,
  typedSecret,
  validateModelForm,
  type ProviderFormValues,
  type ProviderSource,
} from '../../session/agentProviders';
import { Field } from '../field';
import { ContextWindowField, ModelConfigList, ReasoningEffortPicker } from './model-config';
import { iconSource } from '../icon';
import { Notice } from '../notice';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { SecretInput } from './secret-input';
import { SelectMenu } from './select-menu';
import { Button } from '@todex/beui/beui/components/button';
import { Text } from '../text';
import { Input } from '@todex/beui/beui/components/input';
import { TextArea } from '../text-area';

export type ProviderEditorKind = 'new' | 'edit' | 'adopt';
export type FetchModels = (id: string, settingsConfig: Record<string, unknown>) => Promise<{ id: string; name: string }[]>;

/**
 * Adds, edits or adopts one provider account (the desktop's
 * `ProviderEditor`): in form mode name, id, base URL, API key, and the model
 * (Codex with its context window and reasoning effort; for agents that keep
 * several providers side by side, the models, each configured in its own
 * sheet), with the endpoint's model list on request; a new DeepSeek Harness
 * route picks the built-in DeepSeek route or a custom one. In JSON mode the
 * whole settingsConfig. The API key arrives masked; left alone (in either
 * mode), the mask goes back and the backend keeps the stored key. Entry keys
 * the form does not edit are kept as they were.
 */
export function ProviderEditor({ agent, kind, source, initialId, busy, fetchModels, onCancel, onSave }: {
  agent: ManagedProviderAgent;
  kind: ProviderEditorKind;
  /** The stored profile edited, or the live provider adopted; none adds one. */
  source?: ProviderSource;
  initialId?: string;
  busy: boolean;
  fetchModels: FetchModels;
  onCancel: () => void;
  onSave: (id: string, input: AgentProviderInput) => void;
}) {
  const t = useT();
  const [form, setForm] = useState<ProviderFormValues>(() => initialFormValues(agent, source));
  const [formDirty, setFormDirty] = useState(false);
  const [id, setId] = useState(initialId ?? '');
  const [error, setError] = useState('');
  const [jsonMode, setJsonMode] = useState(false);
  const [jsonText, setJsonText] = useState(() => JSON.stringify(source?.settingsConfig ?? {}, null, 2));
  const [fetched, setFetched] = useState<{ id: string; name: string }[]>();
  const [fetching, setFetching] = useState(false);
  const update = (patch: Partial<ProviderFormValues>) => {
    setForm((current) => ({ ...current, ...patch }));
    setFormDirty(true);
  };
  // The backend holds a key for this provider: an empty input keeps it.
  const [stored] = useState(() => form.apiKey === MASKED_SECRET);
  // Claude Code switches write only the keys a profile manages; anything
  // else in the JSON stays in the profile but no longer reaches settings.json.
  const unmanagedKeys = useMemo(() => {
    if (agent !== 'claude-code' || !jsonMode) return [];
    const parsed = parseSettingsConfig(jsonText);
    return parsed ? claudeUnmanagedKeys(parsed) : [];
  }, [agent, jsonMode, jsonText]);

  // Saved entries per model id, which can complete OpenCode's limit pair.
  const storedModels = useMemo(() => storedModelEntries(agent, source), [agent, source]);

  const isGrok = agent === 'grok-build';
  const isDsh = agent === 'deepseek-harness';
  const grokSubscription = isGrok && form.authMode === 'subscription';
  // dsh's built-in DeepSeek route takes only a key and an endpoint.
  const dshDeepseek = isDsh && id.trim() === DSH_DEEPSEEK_ROUTE;
  const additive = isAdditiveAgent(agent) && !dshDeepseek;
  const pickApiKind = (additive && agent !== 'opencode') || (isGrok && !grokSubscription);

  const idLocked = kind !== 'new';
  const canFetch = grokSubscription || form.baseUrl.trim() !== '';

  const save = () => {
    const name = form.name.trim();
    const providerId = id.trim();
    if (!name || !providerId) {
      setError(t('ap.nameIdRequired'));
      return;
    }
    if (jsonMode) {
      const settingsConfig = parseSettingsConfig(jsonText);
      if (!settingsConfig) {
        setError(t('ap.jsonInvalid'));
        return;
      }
      setError('');
      onSave(providerId, { ...providerInput(agent, form, source), settingsConfig });
      return;
    }
    const invalid = validateModelForm(agent, form, source);
    if (invalid) {
      setError(t(invalid));
      return;
    }
    setError('');
    onSave(providerId, providerInput(agent, form, source));
  };

  const switchMode = (next: string) => {
    if (next === 'json' && !jsonMode && (kind === 'new' || formDirty)) {
      setJsonText(JSON.stringify(buildSettingsConfig(agent, form, source), null, 2));
      setFormDirty(false);
    }
    setJsonMode(next === 'json');
  };

  const runFetch = async () => {
    setFetching(true);
    try {
      setFetched(await fetchModels(id.trim(), buildSettingsConfig(agent, form, source)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('ap.failed'));
    } finally {
      setFetching(false);
    }
  };

  /** A fetched model picks the model, or (several side by side) joins or leaves the list. */
  const pickModel = (modelId: string) => {
    if (!additive) {
      update({ model: modelId });
      return;
    }
    const chosen = form.models.some((model) => model.id === modelId);
    update({ models: chosen ? form.models.filter((model) => model.id !== modelId) : [...form.models, emptyModelEntry(modelId)] });
  };
  const chosenModels = additive ? form.models.map((model) => model.id) : [form.model.trim()];

  /** The desktop's route kind select for a new dsh route: the built-in DeepSeek route takes the reserved id and no models. */
  const pickDshRoute = (route: 'deepseek' | 'custom') => {
    if (route === 'deepseek') {
      setId(DSH_DEEPSEEK_ROUTE);
      update({ apiKind: '', models: [], name: form.name || 'DeepSeek' });
    } else {
      if (dshDeepseek) setId('');
      update({ apiKind: form.apiKind || DSH_API_KINDS[0] });
    }
  };

  const modelFetch = (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        <Button size="sm" variant="secondary" disabled={!canFetch} loading={fetching} onPress={() => { void runFetch(); }} startIcon={iconSource('refresh')}>
          {t('ap.fetchModels')}
        </Button>
        <Text size="sm" className="flex-1 text-muted">
          {!canFetch ? t('ap.modelFetchNeedsBaseUrl') : fetched ? (fetched.length ? t('ap.modelsFetched', { count: fetched.length }) : t('ap.noModels')) : ''}
        </Text>
      </View>
      {fetched?.length ? (
        <View className="flex-row flex-wrap gap-1.5">
          {fetched.map((model) => {
            const chosen = chosenModels.includes(model.id);
            return (
              <Pressable
                key={model.id}
                accessibilityRole="button"
                accessibilityState={{ selected: chosen }}
                accessibilityLabel={model.name || model.id}
                onPress={() => pickModel(model.id)}
                className={`rounded-full border px-2.5 py-1 ${chosen ? 'border-primary bg-primary' : 'border-border bg-surface'}`}
              >
                <Text size="xs" numberOfLines={1} className={chosen ? 'text-on-primary' : 'text-foreground'}>{model.id}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );

  return (
    <View className="gap-4">
      <View className="flex-row items-center gap-3">
        <Text className="flex-1 font-semibold">{kind === 'new' ? t('ap.add') : kind === 'adopt' ? t('ap.adopt') : t('ap.edit')}</Text>
        <Tabs value={jsonMode ? 'json' : 'form'} onValueChange={switchMode} variant="segment">
          <TabsList>
            <TabsTrigger value="form">{t('ap.formMode')}</TabsTrigger>
            <TabsTrigger value="json">{t('ap.jsonMode')}</TabsTrigger>
          </TabsList>
        </Tabs>
      </View>
      {kind === 'adopt' ? <Text size="sm" className="text-muted">{t('ap.adoptParsed')}</Text> : null}
      <Field label={t('ap.name')}>
        <Input value={form.name} onChangeText={(name) => update({ name })} accessibilityLabel={t('ap.name')} />
      </Field>
      <Field label={t('ap.providerId')} isDisabled={idLocked}>
        <Input disabled={idLocked} value={id} onChangeText={setId} accessibilityLabel={t('ap.providerId')} placeholder="my-provider" autoCapitalize="none" autoCorrect={false} />
      </Field>

      {jsonMode ? (
        <>
          <Field label={t('ap.settingsConfig')} hint={stored ? t('ap.secretKept') : undefined}>
            <TextArea className="h-72" value={jsonText} onChangeText={setJsonText} accessibilityLabel={t('ap.settingsConfig')} autoCapitalize="none" autoCorrect={false} spellCheck={false} inputClassName="font-mono text-xs" />
          </Field>
          {unmanagedKeys.length ? <Notice status="warning" description={t('ap.unmanagedKeys', { count: unmanagedKeys.length, keys: unmanagedKeys.join(', ') })} /> : null}
        </>
      ) : (
      <>

      {isGrok ? (
        <View className="flex-row items-center gap-3">
          <Text className="flex-1">{t('ap.authMode')}</Text>
          <SelectMenu
            label={t('ap.authMode')}
            value={form.authMode}
            options={[{ id: 'subscription', label: t('ap.authSubscription') }, { id: 'api', label: t('ap.authApi') }]}
            onChange={(authMode) => update({ authMode })}
          />
        </View>
      ) : null}

      {isDsh && kind === 'new' ? (
        <View className="flex-row items-center gap-3">
          <Text className="flex-1">{t('ap.dshRouteKind')}</Text>
          <SelectMenu
            label={t('ap.dshRouteKind')}
            value={dshDeepseek ? 'deepseek' : 'custom'}
            options={[{ id: 'deepseek', label: t('ap.dshRouteDeepseek') }, { id: 'custom', label: t('ap.dshRouteCustom') }]}
            onChange={pickDshRoute}
          />
        </View>
      ) : null}

      {grokSubscription ? <Text size="sm" className="text-muted">{t('ap.grokSubscriptionHint')}</Text> : (
        <>
          <Field label={t('ap.baseUrl')} hint={isGrok ? t('ap.grokBaseUrlHint') : dshDeepseek ? t('ap.dshDeepseekBaseUrlHint') : undefined}>
            <Input value={form.baseUrl} onChangeText={(baseUrl) => update({ baseUrl })} accessibilityLabel={t('ap.baseUrl')} placeholder="https://" autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" />
          </Field>
          <Field label={t('ap.apiKey')} hint={stored ? t('settingsPage.secretKeptHint') : undefined}>
            <SecretInput
              value={shownSecret(form.apiKey)}
              onChangeText={(typed) => update({ apiKey: typedSecret(typed, stored) })}
              label={t('ap.apiKey')}
              placeholder={form.apiKey === MASKED_SECRET ? t('cliSettings.secretStored') : t('cliSettings.unset')}
            />
          </Field>
          {stored && form.apiKey === MASKED_SECRET ? (
            <Button size="sm" variant="ghost" className="self-start" onPress={() => update({ apiKey: '' })}>{t('cliSettings.secretClear')}</Button>
          ) : null}
        </>
      )}

      {additive ? (
        <ModelConfigList agent={agent} models={form.models} stored={storedModels} onChange={(models) => update({ models })} />
      ) : dshDeepseek ? null : (
        <Field label={t('ap.model')} hint={grokSubscription ? t('ap.grokModelHint') : undefined}>
          <Input value={form.model} onChangeText={(model) => update({ model })} accessibilityLabel={t('ap.model')} autoCapitalize="none" autoCorrect={false} />
        </Field>
      )}

      {agent === 'codex' ? (
        <>
          <ContextWindowField value={form.contextWindow} onChange={(contextWindow) => update({ contextWindow })} />
          <ReasoningEffortPicker value={form.reasoningEffort} onChange={(reasoningEffort) => update({ reasoningEffort })} />
        </>
      ) : null}

      {pickApiKind ? (
        <View className="flex-row items-center gap-3">
          <Text className="flex-1">{t('ap.apiKind')}</Text>
          <SelectMenu
            label={t('ap.apiKind')}
            value={form.apiKind}
            options={[...(form.apiKind ? [] : [{ id: '', label: t('cliSettings.unset') }]), ...apiKindOptions(agent, form.apiKind).map((kind) => ({ id: kind, label: kind }))]}
            onChange={(apiKind) => update({ apiKind })}
          />
        </View>
      ) : null}

      {dshDeepseek ? null : modelFetch}
      {isDsh ? <Text size="sm" className="text-muted">{t(dshDeepseek ? 'ap.dshDeepseekHint' : 'ap.dshCustomHint')}</Text> : null}
      </>
      )}

      {error ? <Notice status="danger" description={error} /> : null}
      <View className="flex-row gap-2">
        <Button disabled={busy} onPress={save}>{t('ap.save')}</Button>
        <Button variant="secondary" onPress={onCancel}>{t('ap.cancel')}</Button>
      </View>
    </View>
  );
}
