import type { AgentProviderInput, AgentProviderProfile, ManagedProviderAgent } from '@todex/protocol/v2';
import { useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import {
  DSH_DEEPSEEK_ROUTE,
  MASKED_SECRET,
  apiKindOptions,
  emptyModelEntry,
  initialFormValues,
  isAdditiveAgent,
  providerInput,
  shownSecret,
  typedSecret,
  validateModelForm,
  type ProviderFormValues,
} from '../../session/agentProviders';
import { Field } from '../field';
import { Notice } from '../notice';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Text } from '../ui/text';
import { Textarea, TextareaInput } from '../ui/textarea';
import { SecretInput } from './secret-input';
import { SelectMenu } from './select-menu';

const modelLines = (text: string) => [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))];

/**
 * Adds or edits one provider account (the desktop's `ProviderEditor`, form
 * mode): name, id, base URL, API key, and the model (or, for agents that keep
 * several providers side by side, the model ids). The API key arrives masked;
 * left alone, the mask goes back and the backend keeps the stored key. Model
 * details the phone does not edit (context window, thinking levels) are kept
 * as they were.
 */
export function ProviderEditor({ agent, profile, busy, onCancel, onSave }: {
  agent: ManagedProviderAgent;
  /** The provider edited; none adds one. */
  profile?: AgentProviderProfile;
  busy: boolean;
  onCancel: () => void;
  onSave: (id: string, input: AgentProviderInput) => void;
}) {
  const t = useT();
  const [form, setForm] = useState<ProviderFormValues>(() => initialFormValues(agent, profile));
  const [id, setId] = useState(profile?.id ?? '');
  const [modelsText, setModelsText] = useState(() => form.models.map((model) => model.id).join('\n'));
  const [error, setError] = useState('');
  const update = (patch: Partial<ProviderFormValues>) => setForm((current) => ({ ...current, ...patch }));
  // The backend holds a key for this provider: an empty input keeps it.
  const [stored] = useState(() => form.apiKey === MASKED_SECRET);

  const isGrok = agent === 'grok-build';
  const grokSubscription = isGrok && form.authMode === 'subscription';
  // dsh's built-in DeepSeek route takes only a key and an endpoint.
  const dshDeepseek = agent === 'deepseek-harness' && id.trim() === DSH_DEEPSEEK_ROUTE;
  const additive = isAdditiveAgent(agent) && !dshDeepseek;
  const pickApiKind = (additive && agent !== 'opencode') || (isGrok && !grokSubscription);

  const save = () => {
    const name = form.name.trim();
    const providerId = id.trim();
    if (!name || !providerId) {
      setError(t('ap.nameIdRequired'));
      return;
    }
    const invalid = validateModelForm(agent, form, profile);
    if (invalid) {
      setError(t(invalid));
      return;
    }
    setError('');
    onSave(providerId, providerInput(agent, form, profile));
  };

  return (
    <View className="gap-4">
      <Text className="font-semibold">{profile ? t('ap.edit') : t('ap.add')}</Text>
      <Field label={t('ap.name')}>
        <Input>
          <InputField value={form.name} onChangeText={(name) => update({ name })} accessibilityLabel={t('ap.name')} />
        </Input>
      </Field>
      <Field label={t('ap.providerId')} isDisabled={Boolean(profile)}>
        <Input isDisabled={Boolean(profile)}>
          <InputField value={id} onChangeText={setId} accessibilityLabel={t('ap.providerId')} placeholder="my-provider" autoCapitalize="none" autoCorrect={false} />
        </Input>
      </Field>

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

      {error ? <Notice status="danger" description={error} /> : null}
      <View className="flex-row gap-2">
        <Button isDisabled={busy} onPress={save}><ButtonText>{t('ap.save')}</ButtonText></Button>
        <Button variant="secondary" onPress={onCancel}><ButtonText>{t('ap.cancel')}</ButtonText></Button>
      </View>
    </View>
  );
}
