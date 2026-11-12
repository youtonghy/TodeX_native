import type { AgentProviderInput, ManagedProviderAgent } from '@todex/protocol/v2';
import { useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import {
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
  typedSecret,
  validateModelForm,
  type ProviderFormValues,
  type ProviderSource,
} from '../../session/agentProviders';
import { Field } from '../field';
import { Icon } from '../icon';
import { Notice } from '../notice';
import { Button, ButtonSpinner, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Tabs, TabsTrigger, TabsTriggerText } from '../ui/tabs';
import { Text } from '../ui/text';
import { Textarea, TextareaInput } from '../ui/textarea';
import { SecretInput } from './secret-input';
import { SelectMenu } from './select-menu';

const modelLines = (text: string) => [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))];

export type ProviderEditorKind = 'new' | 'edit' | 'adopt';
export type FetchModels = (id: string, settingsConfig: Record<string, unknown>) => Promise<{ id: string; name: string }[]>;

/**
 * Adds, edits or adopts one provider account (the desktop's
 * `ProviderEditor`): in form mode name, id, base URL, API key, and the model
 * (or, for agents that keep several providers side by side, the model ids),
 * with the endpoint's model list on request; in JSON mode the whole
 * settingsConfig. The API key arrives masked; left alone (in either mode),
 * the mask goes back and the backend keeps the stored key. Model details the
 * form does not edit (context window, thinking levels) are kept as they were.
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
  const [modelsText, setModelsText] = useState(() => form.models.map((model) => model.id).join('\n'));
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

  const isGrok = agent === 'grok-build';
  const grokSubscription = isGrok && form.authMode === 'subscription';
  // dsh's built-in DeepSeek route takes only a key and an endpoint.
  const dshDeepseek = agent === 'deepseek-harness' && id.trim() === DSH_DEEPSEEK_ROUTE;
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
    const ids = modelLines(modelsText);
    const next = ids.includes(modelId) ? ids.filter((item) => item !== modelId) : [...ids, modelId];
    setModelsText(next.join('\n'));
    update({ models: next.map((item) => form.models.find((model) => model.id === item) ?? emptyModelEntry(item)) });
  };
  const chosenModels = additive ? modelLines(modelsText) : [form.model.trim()];

  const modelFetch = (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        <Button size="sm" variant="secondary" isDisabled={fetching || !canFetch} onPress={() => { void runFetch(); }}>
          {fetching ? <ButtonSpinner /> : <Icon name="refresh" size={16} className="text-foreground" />}
          <ButtonText>{t('ap.fetchModels')}</ButtonText>
        </Button>
        <Text size="sm" className="flex-1 text-muted-foreground">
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
                className={`rounded-full border px-2.5 py-1 ${chosen ? 'border-primary bg-primary' : 'border-border bg-card'}`}
              >
                <Text size="xs" numberOfLines={1} className={chosen ? 'text-primary-foreground' : 'text-foreground'}>{model.id}</Text>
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
        <Tabs value={jsonMode ? 'json' : 'form'} onValueChange={switchMode}>
          <TabsTrigger value="form"><TabsTriggerText>{t('ap.formMode')}</TabsTriggerText></TabsTrigger>
          <TabsTrigger value="json"><TabsTriggerText>{t('ap.jsonMode')}</TabsTriggerText></TabsTrigger>
        </Tabs>
      </View>
      {kind === 'adopt' ? <Text size="sm" className="text-muted-foreground">{t('ap.adoptParsed')}</Text> : null}
      <Field label={t('ap.name')}>
        <Input>
          <InputField value={form.name} onChangeText={(name) => update({ name })} accessibilityLabel={t('ap.name')} />
        </Input>
      </Field>
      <Field label={t('ap.providerId')} isDisabled={idLocked}>
        <Input isDisabled={idLocked}>
          <InputField value={id} onChangeText={setId} accessibilityLabel={t('ap.providerId')} placeholder="my-provider" autoCapitalize="none" autoCorrect={false} />
        </Input>
      </Field>

      {jsonMode ? (
        <>
          <Field label={t('ap.settingsConfig')} hint={stored ? t('ap.secretKept') : undefined}>
            <Textarea className="h-72">
              <TextareaInput
                value={jsonText}
                onChangeText={setJsonText}
                accessibilityLabel={t('ap.settingsConfig')}
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                className="font-mono text-xs"
              />
            </Textarea>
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

      {grokSubscription ? <Text size="sm" className="text-muted-foreground">{t('ap.grokSubscriptionHint')}</Text> : (
        <>
          <Field label={t('ap.baseUrl')} hint={isGrok ? t('ap.grokBaseUrlHint') : dshDeepseek ? t('ap.dshDeepseekBaseUrlHint') : undefined}>
            <Input>
              <InputField
                value={form.baseUrl}
                onChangeText={(baseUrl) => update({ baseUrl })}
                accessibilityLabel={t('ap.baseUrl')}
                placeholder="https://"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                inputMode="url"
              />
            </Input>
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
            <Button size="sm" variant="ghost" className="self-start" onPress={() => update({ apiKey: '' })}>
              <ButtonText>{t('cliSettings.secretClear')}</ButtonText>
            </Button>
          ) : null}
        </>
      )}

      {additive ? (
        <Field label={t('ap.models')} hint={t('settingsPage.modelIdsHint')}>
          <Textarea>
            <TextareaInput
              value={modelsText}
              onChangeText={(text) => {
                setModelsText(text);
                // Models already configured keep their details; new ids start empty.
                update({ models: modelLines(text).map((modelId) => form.models.find((model) => model.id === modelId) ?? emptyModelEntry(modelId)) });
              }}
              accessibilityLabel={t('ap.models')}
              autoCapitalize="none"
              autoCorrect={false}
              className="font-mono"
            />
          </Textarea>
        </Field>
      ) : (
        <Field label={t('ap.model')} hint={grokSubscription ? t('ap.grokModelHint') : undefined}>
          <Input>
            <InputField value={form.model} onChangeText={(model) => update({ model })} accessibilityLabel={t('ap.model')} autoCapitalize="none" autoCorrect={false} />
          </Input>
        </Field>
      )}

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

      {modelFetch}
      </>
      )}

      {error ? <Notice status="danger" description={error} /> : null}
      <View className="flex-row gap-2">
        <Button isDisabled={busy} onPress={save}><ButtonText>{t('ap.save')}</ButtonText></Button>
        <Button variant="secondary" onPress={onCancel}><ButtonText>{t('ap.cancel')}</ButtonText></Button>
      </View>
    </View>
  );
}
