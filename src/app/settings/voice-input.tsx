import { ConnectionError } from '@todex/protocol/connectionError';
import {
  TRANSCRIPTION_DEFAULTS,
  TRANSCRIPTION_MASKED_KEY,
  TRANSCRIPTION_PROVIDERS,
  type TranscriptionProvider,
  type TranscriptionServiceSettings,
  type TranscriptionSettings,
  type TranscriptionSettingsInput,
} from '@todex/protocol/transcription';
import type { V2ApiClient } from '@todex/protocol/v2';
import { Button } from '@todex/beui/beui/components/button';
import { Input } from '@todex/beui/beui/components/input';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Card } from '../../components/card';
import { VoiceInputButton } from '../../components/chat/voice-input-button';
import { Field } from '../../components/field';
import { ListGroup } from '../../components/list-group';
import { Notice } from '../../components/notice';
import { useNotify } from '../../components/notify';
import { BackendGate, BackendScopeRow, usePanelBackend } from '../../components/settings/backend-scope';
import { SecretInput } from '../../components/settings/secret-input';
import { SelectMenu, type SelectOption } from '../../components/settings/select-menu';
import { Spinner } from '../../components/spinner';
import { Divider, Heading, Text } from '../../components/text';
import { getLocale, useT } from '../../i18n';
import { noteVoiceService, useVoiceInput, voiceInputSupported } from '../../session/voiceInput';

const PROVIDER_LABELS: Record<TranscriptionProvider, string> = {
  openai: 'OpenAI',
  gemini: 'Gemini',
  deepseek: 'DeepSeek',
};

const LANGUAGES = ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'pt', 'ru'] as const;

const LANGUAGE_FALLBACK_NAMES: Record<string, string> = {
  zh: '中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  pt: 'Português',
  ru: 'Русский',
};

function languageDisplayName(code: string, locale: string): string {
  try {
    const DisplayNames = (Intl as unknown as { DisplayNames?: new (locales: string[], options: { type: 'language' }) => { of: (id: string) => string | undefined } }).DisplayNames;
    if (DisplayNames) {
      const resolved = new DisplayNames([locale], { type: 'language' }).of(code);
      if (resolved) return resolved;
    }
  } catch {
    // Hermes without Intl.DisplayNames falls back to native names.
  }
  return LANGUAGE_FALLBACK_NAMES[code] ?? code;
}

/** What `PUT /v2/transcription/settings` takes: stored settings without read-only fields. */
function inputOf({ ready: _ready, maxDurationMs: _maxDurationMs, ...input }: TranscriptionSettings): TranscriptionSettingsInput {
  return input;
}

/** Settings → Voice input (the desktop's `VoiceInputSettings`). */
export default function VoiceInputSettingsScreen() {
  const t = useT();
  const backend = usePanelBackend();

  return (
    <>
      <Stack.Screen options={{ title: t('voice.title') }} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1 bg-background"
        contentContainerClassName="gap-4 p-4 pb-12"
      >
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          {backend.profile ? (
            <BackendVoiceInputSettings
              key={`${backend.profile.id}:${backend.status.epoch}`}
              backendId={backend.profile.id}
              api={backend.api}
            />
          ) : null}
        </BackendGate>
      </ScrollView>
    </>
  );
}

function BackendVoiceInputSettings({ backendId, api }: {
  backendId: string;
  api: () => V2ApiClient | null;
}) {
  const t = useT();
  const notify = useNotify();
  const locale = getLocale();
  // `null`: backend predates voice input (404); `undefined`: loading.
  const [settings, setSettings] = useState<TranscriptionSettings | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const client = api();
    if (!client) return;
    void client.getTranscriptionSettings().then(
      (loaded) => {
        if (!active) return;
        setSettings(loaded);
        noteVoiceService(backendId, loaded);
      },
      (error: unknown) => {
        if (!active) return;
        if (error instanceof ConnectionError && error.httpStatus === 404) {
          setSettings(null);
        } else {
          notify({ status: 'danger', title: t('voice.loadFailed'), description: error instanceof Error ? error.message : undefined });
        }
      },
    );
    return () => { active = false; };
  }, [api, backendId, notify, t]);

  const save = useCallback(async (patch: Partial<TranscriptionSettingsInput>): Promise<boolean> => {
    const client = api();
    if (!settings || !client) return false;
    setSaving(true);
    try {
      const saved = await client.setTranscriptionSettings({ ...inputOf(settings), ...patch });
      setSettings(saved);
      noteVoiceService(backendId, saved);
      return true;
    } catch (error) {
      notify({ status: 'danger', title: t('voice.saveFailed'), description: error instanceof Error ? error.message : undefined });
      return false;
    } finally {
      setSaving(false);
    }
  }, [api, backendId, notify, settings, t]);

  const serviceOptions = useMemo<SelectOption<'off' | TranscriptionProvider>[]>(() => [
    { id: 'off', label: t('voice.serviceOff') },
    ...TRANSCRIPTION_PROVIDERS.map((id) => ({ id, label: PROVIDER_LABELS[id] })),
  ], [t]);

  const language = settings?.language ?? '';
  const languageOptions = useMemo<SelectOption<string>[]>(() => {
    const codes: string[] = !language || (LANGUAGES as readonly string[]).includes(language)
      ? [...LANGUAGES]
      : [language, ...LANGUAGES];
    return [
      { id: 'auto', label: t('voice.languageAuto') },
      ...codes.map((code) => ({ id: code, label: languageDisplayName(code, locale) })),
    ];
  }, [language, locale, t]);

  if (settings === undefined) {
    return (
      <View className="items-center py-8">
        <Spinner />
      </View>
    );
  }
  if (settings === null) {
    return <Notice status="warning" title={t('voice.unsupported')} />;
  }

  const provider = settings.provider;
  const disabled = saving;

  return (
    <View className="gap-4">
      <Text size="sm" className="text-muted">{t('voice.description')}</Text>

      <ListGroup>
        <View className="flex-row items-center justify-between gap-3 px-4 py-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text size="sm" className="font-medium text-foreground">{t('voice.service')}</Text>
            <Text size="xs" className="text-muted">{t('voice.serviceHint')}</Text>
          </View>
          <SelectMenu
            label={t('voice.service')}
            value={provider ?? 'off'}
            options={serviceOptions}
            isDisabled={disabled}
            onChange={(value) => {
              void save({ provider: value === 'off' ? null : value });
            }}
          />
        </View>

        {provider && provider !== 'deepseek' ? (
          <>
            <Divider />
            <View className="flex-row items-center justify-between gap-3 px-4 py-3">
              <View className="min-w-0 flex-1 gap-0.5">
                <Text size="sm" className="font-medium text-foreground">{t('voice.language')}</Text>
                <Text size="xs" className="text-muted">{t('voice.languageHint')}</Text>
              </View>
              <SelectMenu
                label={t('voice.language')}
                value={language || 'auto'}
                options={languageOptions}
                isDisabled={disabled}
                onChange={(value) => {
                  void save({ language: value === 'auto' ? '' : value });
                }}
              />
            </View>
          </>
        ) : null}

        {provider ? (
          <>
            <Divider />
            <View className="px-4 py-2.5">
              <Text size="xs" className="text-muted">
                {t('voice.limit', { service: PROVIDER_LABELS[provider], seconds: Math.round(settings.maxDurationMs / 1000) })}
              </Text>
            </View>
          </>
        ) : null}
      </ListGroup>

      {provider ? (
        <ServiceForm
          key={provider}
          provider={provider}
          stored={settings[provider]}
          saving={saving}
          onSave={(service) => save({ [provider]: service })}
        />
      ) : null}

      {settings.ready ? <VoiceTest key={provider ?? 'none'} backendId={backendId} api={api} /> : null}

      {!voiceInputSupported() ? (
        <Notice status="warning" title={t('voice.insecure')} />
      ) : null}
    </View>
  );
}

function ServiceForm({ provider, stored, saving, onSave }: {
  provider: TranscriptionProvider;
  stored: TranscriptionServiceSettings;
  saving: boolean;
  onSave: (service: TranscriptionServiceSettings) => Promise<boolean>;
}) {
  const t = useT();
  const defaults = TRANSCRIPTION_DEFAULTS[provider];
  const hasKey = stored.apiKey !== '';
  const [apiKey, setApiKey] = useState('');
  const [baseUrl, setBaseUrl] = useState(stored.baseUrl);
  const [model, setModel] = useState(stored.model);

  const addressChanged = baseUrl.trim().replace(/\/+$/, '') !== stored.baseUrl;
  // The backend never sends a stored key to an address it was not entered for.
  const needsKey = hasKey && addressChanged && !apiKey.trim();
  const changed = apiKey.trim() !== '' || addressChanged || model.trim() !== stored.model;

  const submit = () => {
    if (!changed || needsKey || saving) return;
    void onSave({
      apiKey: apiKey.trim() || (hasKey ? TRANSCRIPTION_MASKED_KEY : ''),
      baseUrl: baseUrl.trim(),
      model: model.trim(),
    }).then((saved) => {
      if (saved) setApiKey('');
    });
  };

  return (
    <Card className="gap-4">
      <Heading size="md">{PROVIDER_LABELS[provider]}</Heading>
      <Field label={t('voice.apiKey')} hint={needsKey ? t('voice.apiKeyAgain') : t('voice.apiKeyHint')} error={needsKey ? t('voice.apiKeyAgain') : undefined}>
        <SecretInput
          label={t('voice.apiKey')}
          value={apiKey}
          onChangeText={setApiKey}
          placeholder={hasKey ? t('voice.apiKeySaved') : undefined}
          isDisabled={saving}
        />
      </Field>
      {defaults.model ? (
        <Field label={t('voice.model')} hint={t('voice.modelHint')}>
          <Input
            accessibilityLabel={t('voice.model')}
            value={model}
            onChangeText={setModel}
            placeholder={defaults.model}
            autoCapitalize="none"
            autoCorrect={false}
            disabled={saving}
          />
        </Field>
      ) : null}
      <Field label={t('voice.baseUrl')}>
        <Input
          accessibilityLabel={t('voice.baseUrl')}
          value={baseUrl}
          onChangeText={setBaseUrl}
          placeholder={defaults.baseUrl}
          autoCapitalize="none"
          autoCorrect={false}
          disabled={saving}
        />
      </Field>
      <View className="flex-row justify-end gap-2">
        {hasKey ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={saving}
            onPress={() => { void onSave({ ...stored, apiKey: '' }); }}
          >
            {t('voice.removeKey')}
          </Button>
        ) : null}
        <Button size="sm" disabled={!changed || needsKey || saving} loading={saving} onPress={submit}>
          {t('common.save')}
        </Button>
      </View>
    </Card>
  );
}

function VoiceTest({ backendId, api }: {
  backendId: string;
  api: () => V2ApiClient | null;
}) {
  const t = useT();
  const notify = useNotify();
  const [heard, setHeard] = useState('');
  const onTranscript = useCallback((_target: string, text: string) => setHeard(text), []);
  const voice = useVoiceInput({ target: 'settings', backendId, api, onTranscript, notify });
  if (!voiceInputSupported()) return null;
  return (
    <Card className="gap-2">
      <View className="flex-row items-center justify-between gap-3">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text size="sm" className="font-medium text-foreground">{t('voice.test')}</Text>
          <Text size="xs" className="text-muted">{t('voice.testHint')}</Text>
        </View>
        <VoiceInputButton voice={voice} />
      </View>
      {heard ? <Text size="sm" className="text-foreground" selectable>{heard}</Text> : null}
    </Card>
  );
}
