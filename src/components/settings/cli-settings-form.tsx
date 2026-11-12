import type { CliSettingsDocument, V2ApiClient } from '@todex/protocol/v2';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import {
  ENV_NAME,
  envFromRows,
  envRows,
  fieldId,
  getAt,
  mergePatch,
  saveCliSettings,
  setAt,
  type CliSettingsSchema,
  type SettingsObject,
} from '../../session/cliSettings';
import { Dialog } from '../dialog';
import { Icon } from '../icon';
import { ListGroup } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { SecretInput } from './secret-input';
import { SettingsSection } from './section';
import { SettingsField } from './settings-field';

type EnvRow = { key: number; name: string; value: string };

const key = (value: string): MessageKey => value as MessageKey;

/** Which part of the settings file the page shows. */
export type CliSettingsView = 'form' | 'env';

/**
 * A CLI's user settings file on the backend host (the desktop's
 * `CliSettingsEditor`): the form and the environment variables edit one
 * draft; saving asks first (the file can define hooks and shell commands)
 * and sends only the changed keys as a merge patch with the file's revision.
 * A stale revision reloads the file and replays the edits on top.
 */
export function CliSettingsForm({ schema, api, view }: { schema: CliSettingsSchema; api: () => V2ApiClient | null; view: CliSettingsView }) {
  const t = useT();
  const notify = useNotify();
  const { provider, envPath } = schema;
  const [doc, setDoc] = useState<CliSettingsDocument>();
  const [loadError, setLoadError] = useState<string>();
  const [draft, setDraft] = useState<SettingsObject>({});
  const [env, setEnv] = useState<EnvRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const nextKey = useRef(0);

  /** Takes in a document; `draftSettings` replaces the form state (default: the saved settings). */
  const adopt = useCallback((next: CliSettingsDocument, draftSettings?: SettingsObject) => {
    setDoc(next);
    const settings = draftSettings ?? next.settings ?? {};
    setDraft(settings);
    setEnv((envPath ? envRows(settings, envPath) : []).map((row) => ({ ...row, key: nextKey.current++ })));
  }, [envPath]);

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const client = api();
    if (!client) return;
    let current = true;
    client.getCliSettings(provider).then(
      (next) => { if (current) adopt(next); },
      (error: unknown) => { if (current) setLoadError(error instanceof Error ? error.message : t('cliSettings.readFailed')); },
    );
    return () => { current = false; };
  }, [adopt, api, provider, t, attempt]);
  const retry = () => {
    setLoadError(undefined);
    setAttempt((count) => count + 1);
  };

  const saved = doc?.settings ?? null;
  const formNext = useMemo(() => (envPath ? setAt(draft, envPath, envFromRows(env)) : draft), [draft, env, envPath]);
  const patch = useMemo(() => (saved ? mergePatch(saved, formNext) : {}), [saved, formNext]);
  const dirty = Object.keys(patch).length > 0;
  const envInvalid = env.some((row) => row.name.trim() !== '' && !ENV_NAME.test(row.name.trim()));
  const canSave = Boolean(doc) && Boolean(saved) && !saving && dirty && !envInvalid;

  const save = async () => {
    const client = api();
    if (!doc || !client) return;
    setSaving(true);
    try {
      const result = await saveCliSettings(client, provider, doc, patch);
      if (result.kind === 'saved') {
        adopt(result.doc);
        notify({ status: 'success', title: t('cliSettings.saved', { name: schema.name }) });
      } else {
        adopt(result.doc, result.draft);
        notify({ status: 'warning', title: t('cliSettings.conflict') });
      }
    } catch (error) {
      notify({ status: 'danger', title: error instanceof Error ? error.message : t('cliSettings.saveFailed') });
    } finally {
      setSaving(false);
    }
  };

  if (loadError) {
    return (
      <Notice status="danger" title={t('cliSettings.readFailed')} description={loadError}>
        <View className="flex-row">
          <Button size="sm" variant="secondary" onPress={retry}><ButtonText>{t('cliSettings.retry')}</ButtonText></Button>
        </View>
      </Notice>
    );
  }
  if (!doc) return <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={t('cliSettings.reading')} /></View>;

  const updateRow = (rowKey: number, changes: Partial<EnvRow>) => setEnv((rows) => rows.map((row) => (row.key === rowKey ? { ...row, ...changes } : row)));

  return (
    <View className="gap-5">
      <Text size="sm" className="font-mono text-muted-foreground" numberOfLines={2} selectable>{doc.path}</Text>
      {/* A file that does not parse cannot be edited here (the desktop's raw editor is not ported). */}
      {!saved ? <Notice status="warning" title={t('cliSettings.parseError', { file: doc.path.split(/[\\/]/).pop() ?? doc.path })} description={doc.parseError} /> : null}

      {saved && view === 'form' ? (
        <>
          <Text size="sm" className="text-muted-foreground">{doc.exists ? t(schema.hints.scope) : t('cliSettings.missingHint')}</Text>
          {schema.groups.map((group) => (
            <SettingsSection key={group.id} title={t(key(`${schema.keyPrefix}.group.${group.id}`))}>
              <ListGroup>
                {group.fields.map((field) => (
                  <SettingsField
                    key={fieldId(field.path)}
                    field={field}
                    keyPrefix={schema.keyPrefix}
                    value={getAt(draft, field.path)}
                    onChange={(value) => setDraft((current) => setAt(current, field.path, value))}
                  />
                ))}
              </ListGroup>
            </SettingsSection>
          ))}
          <Text size="sm" className="text-muted-foreground">{t('settingsPage.moreOnDesktop')}</Text>
        </>
      ) : null}

      {saved && view === 'env' && envPath ? (
        <SettingsSection hint={schema.hints.env ? t(schema.hints.env) : undefined}>
          <ListGroup>
            {[
              ...env.map((row) => {
                const invalid = row.name.trim() !== '' && !ENV_NAME.test(row.name.trim());
                return (
                  <View key={row.key} className="gap-2 px-4 py-3">
                    <View className="flex-row items-center gap-2">
                      <Input isInvalid={invalid} className="flex-1">
                        <InputField
                          value={row.name}
                          onChangeText={(name) => updateRow(row.key, { name })}
                          accessibilityLabel={t('cliSettings.envName')}
                          placeholder="NAME"
                          autoCapitalize="characters"
                          autoCorrect={false}
                          className="font-mono"
                        />
                      </Input>
                      <Button size="icon" variant="ghost" accessibilityLabel={t('cliSettings.removeEnv', { name: row.name })} onPress={() => setEnv((rows) => rows.filter((item) => item.key !== row.key))}>
                        <Icon name="trash-outline" size={18} className="text-muted-foreground" />
                      </Button>
                    </View>
                    {invalid ? <Text size="sm" className="text-destructive">{t('cliSettings.envNameInvalid')}</Text> : null}
                    <SecretInput value={row.value} onChangeText={(value) => updateRow(row.key, { value })} label={t('cliSettings.envValue', { name: row.name })} />
                  </View>
                );
              }),
              <View key="add" className="px-2 py-1.5">
                <Button size="sm" variant="ghost" className="self-start" onPress={() => setEnv((rows) => [...rows, { key: nextKey.current++, name: '', value: '' }])}>
                  <Icon name="add" size={16} className="text-foreground" />
                  <ButtonText>{t('cliSettings.addEnv')}</ButtonText>
                </Button>
              </View>,
            ]}
          </ListGroup>
        </SettingsSection>
      ) : null}

      {saved ? (
        <Button isDisabled={!canSave} onPress={() => setConfirming(true)}>
          <ButtonText>{saving ? t('settingsPage.saving') : t('common.save')}</ButtonText>
        </Button>
      ) : null}

      <Dialog
        isOpen={confirming}
        onClose={() => setConfirming(false)}
        title={t('settingsPage.confirmSaveTitle', { name: schema.name })}
        description={t('settingsPage.confirmSaveBody', { path: doc.path })}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirming(false)}><ButtonText>{t('common.cancel')}</ButtonText></Button>
            <Button size="sm" onPress={() => { setConfirming(false); void save(); }}><ButtonText>{t('common.save')}</ButtonText></Button>
          </>
        }
      />
    </View>
  );
}
