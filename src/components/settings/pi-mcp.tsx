import { router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { PiMcpServerConfig, V2ApiClient } from '@todex/protocol/v2';
import { useT, type MessageKey } from '../../i18n';
import {
  PI_MCP_EXPOSURES,
  PI_MCP_TEMPLATE,
  PiMcp,
  parsePiMcpEntry,
  piMcpEntry,
  piMcpExposure,
  piMcpForm,
  piMcpFormError,
  piMcpServerPatch,
  piMcpTarget,
  piMcpToggled,
  piMcpTransport,
  type PiMcpForm,
  type PiMcpTransport,
} from '../../session/piMcp';
import { useStore } from '../../session/store';
import { Field } from '../field';
import { Icon } from '../icon';
import { ListGroup, ListGroupItem } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Switch } from '../ui/switch';
import { Tabs, TabsTrigger, TabsTriggerText } from '../ui/tabs';
import { Text } from '../ui/text';
import { Textarea, TextareaInput } from '../ui/textarea';
import { ConfirmDialog, LoadError, Loading, PathLine, useLoadOnFocus, useUnsavedGuard } from './plugin-parts';
import { SettingsSection } from './section';
import { SelectMenu } from './select-menu';

/*
 * Pi's global `mcp.json` (the desktop's `PiMcpPanel`): every change is
 * written at once. A server opens in its own screen (the desktop's modal
 * editor) with a form view and a JSON view.
 */

const key = (value: string): MessageKey => value as MessageKey;

const openServer = (provider: string, name?: string) =>
  router.push({ pathname: '/settings/cli/[provider]/mcp-server', params: name ? { provider, name } : { provider } });

export function PiMcpView({ api, provider }: { api: () => V2ApiClient | null; provider: string }) {
  const t = useT();
  const notify = useNotify();
  const mcp = useMemo(() => new PiMcp(api, notify), [api, notify]);
  const { doc, loadError, busy } = useStore(mcp.state);
  const [removing, setRemoving] = useState<string | null>(null);
  // Back from the server editor, or after the Plugins section switched `builtin:mcp`.
  useLoadOnFocus(useCallback(() => { void mcp.load(); }, [mcp]));

  if (loadError) return <LoadError title={t('piMcp.readFailed')} error={loadError} onRetry={() => { void mcp.load(); }} />;
  if (!doc) return <Loading label={t('piMcp.reading')} />;

  const servers = Object.entries(doc.config?.mcpServers ?? {});
  const autoCodemode = doc.config?.autoEnableCodemode !== false;

  return (
    <View className="gap-5">
      <Text variant="body-2" className="text-text-secondary">{t('piMcp.intro')}</Text>
      <PathLine path={doc.path} />
      {!doc.builtinEnabled ? (
        <Notice status="warning" title={t('piMcp.builtinOff')} description={t('piMcp.builtinOffHint')}>
          <View className="flex-row">
            <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => { void mcp.enableBuiltin(); }}>
              <ButtonText>{t('piMcp.enableBuiltin')}</ButtonText>
            </Button>
          </View>
        </Notice>
      ) : null}
      {doc.adapterInstalled ? <Notice title={t('piMcp.adapter')} description={t('piMcp.adapterHint')} /> : null}
      {doc.parseError ? <Notice status="warning" title={t('piMcp.parseError')} description={doc.parseError} /> : null}
      {doc.config ? (
        <>
          <SettingsSection
            title={t('piMcp.servers')}
            action={(
              <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => openServer(provider)}>
                <Icon name="add" size={16} className="text-text-primary" />
                <ButtonText>{t('piMcp.add')}</ButtonText>
              </Button>
            )}
          >
            <ListGroup>
              {servers.length === 0 ? (
                <ListGroupItem title={t(doc.exists ? 'piMcp.empty' : 'piMcp.missing')} titleClassName="text-text-secondary" />
              ) : servers.map(([name, entry]) => (
                <ServerRow
                  key={name}
                  name={name}
                  entry={entry}
                  busy={busy}
                  onEdit={() => openServer(provider, name)}
                  onRemove={() => setRemoving(name)}
                  onToggle={(enabled) => { void mcp.apply({ mcpServers: { [name]: piMcpToggled(entry, enabled) } }); }}
                />
              ))}
            </ListGroup>
          </SettingsSection>
          <SettingsSection title={t('piMcp.options')}>
            <ListGroup>
              <ListGroupItem
                title={t('piMcp.autoCodemode')}
                description={t('piMcp.autoCodemodeHint')}
                suffix={(
                  <Switch
                    value={autoCodemode}
                    disabled={busy}
                    accessibilityLabel={t('piMcp.autoCodemode')}
                    onValueChange={(enabled) => { void mcp.apply({ autoEnableCodemode: enabled ? null : false }); }}
                  />
                )}
              />
            </ListGroup>
          </SettingsSection>
          <Text variant="body-2" className="text-text-secondary">{t('piMcp.applies')}</Text>
        </>
      ) : null}
      <ConfirmDialog
        isOpen={Boolean(removing)}
        title={t('piMcp.removeTitle')}
        description={removing ? t('piMcp.removeBody', { name: removing }) : undefined}
        confirmLabel={t('piMcp.remove')}
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={() => {
          const name = removing;
          setRemoving(null);
          if (!name) return;
          void mcp.apply({ mcpServers: { [name]: null } }).then((written) => {
            if (written) notify({ status: 'success', title: t('piMcp.removed', { name }) });
          });
        }}
      />
    </View>
  );
}

function ServerRow({ name, entry, busy, onEdit, onRemove, onToggle }: {
  name: string;
  entry: PiMcpServerConfig;
  busy: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onToggle: (enabled: boolean) => void;
}) {
  const t = useT();
  const target = piMcpTarget(entry);
  const exposure = piMcpExposure(entry);
  return (
    <View className="gap-1.5 px-4 py-3">
      <View className="flex-row items-center gap-3">
        <Text variant="body-2" weight="medium" className="min-w-0 flex-1 font-mono" numberOfLines={1}>{name}</Text>
        <Switch value={entry.enabled !== false} disabled={busy} accessibilityLabel={t('piMcp.enable', { name })} onValueChange={onToggle} />
      </View>
      {entry.description ? <Text variant="body-2" className="text-text-secondary" numberOfLines={2}>{entry.description}</Text> : null}
      {target ? <Text variant="caption-1" className="font-mono text-text-secondary" numberOfLines={2}>{target}</Text> : null}
      <View className="flex-row flex-wrap items-center gap-1.5">
        <Tag>{piMcpTransport(entry) === 'http' ? 'HTTP' : 'stdio'}</Tag>
        {exposure && exposure !== 'codemode' ? <Tag tone="accent">{t(key(`piMcp.exposure.${exposure}`))}</Tag> : null}
        <View className="flex-1" />
        <Button size="icon" variant="ghost" accessibilityLabel={t('piMcp.editOf', { name })} isDisabled={busy} onPress={onEdit}>
          <Icon name="create-outline" size={18} className="text-text-secondary" />
        </Button>
        <Button size="icon" variant="ghost" accessibilityLabel={t('piMcp.removeOf', { name })} isDisabled={busy} onPress={onRemove}>
          <Icon name="trash-outline" size={18} className="text-text-secondary" />
        </Button>
      </View>
    </View>
  );
}

/** Reads `mcp.json`, then edits the server `name` (a new one when unset). */
export function PiMcpServerScreen({ api, name }: { api: () => V2ApiClient | null; name?: string }) {
  const t = useT();
  const notify = useNotify();
  const mcp = useMemo(() => new PiMcp(api, notify), [api, notify]);
  const { doc, loadError } = useStore(mcp.state);
  // The entry the editor opened with: a save that renames it, or a reload
  // after a conflict, does not swap the form out from under the user.
  const [opened, setOpened] = useState<PiMcpServerConfig | null>(null);
  useLoadOnFocus(useCallback(() => { if (!mcp.state.get().doc) void mcp.load(); }, [mcp]));

  const servers = doc?.config?.mcpServers ?? {};
  const found = name ? servers[name] : PI_MCP_TEMPLATE;
  if (!opened && doc?.config && found) setOpened(found);

  if (loadError) return <LoadError title={t('piMcp.readFailed')} error={loadError} onRetry={() => { void mcp.load(); }} />;
  if (!doc) return <Loading label={t('piMcp.reading')} />;
  if (!doc.config) return <Notice status="warning" title={t('piMcp.parseError')} description={doc.parseError} />;
  const entry = opened ?? found;
  // Removed elsewhere before it opened: nothing to edit.
  if (!entry) return <Notice status="warning" title={t('piMcp.readFailed')} description={name} />;
  return (
    <ServerEditor
      key={name ?? ''}
      previousName={name ?? null}
      entry={entry}
      others={Object.keys(servers).filter((other) => other !== name)}
      onSubmit={async (nextName, nextEntry) => {
        const written = await mcp.apply({ mcpServers: piMcpServerPatch(name ?? null, nextName, nextEntry) });
        if (written) notify({ status: 'success', title: t(name ? 'piMcp.saved' : 'piMcp.created', { name: nextName }) });
        return written;
      }}
    />
  );
}

type Mode = 'form' | 'json';

function ServerEditor({ previousName, entry, others, onSubmit }: {
  previousName: string | null;
  entry: PiMcpServerConfig;
  others: readonly string[];
  /** Resolves whether it was written. */
  onSubmit: (name: string, entry: PiMcpServerConfig) => Promise<boolean>;
}) {
  const t = useT();
  const [mode, setMode] = useState<Mode>('form');
  // Keys the form does not edit ride along on `base`.
  const [base, setBase] = useState(entry);
  const [initial] = useState(() => piMcpForm(previousName ?? '', entry));
  const [form, setForm] = useState<PiMcpForm>(initial);
  const [json, setJson] = useState('');
  const [jsonStart, setJsonStart] = useState('');
  const [saving, setSaving] = useState(false);
  const update = (changes: Partial<PiMcpForm>) => setForm((current) => ({ ...current, ...changes }));

  const parsed = mode === 'json' ? parsePiMcpEntry(json) : null;
  const formError = piMcpFormError(mode === 'json' && parsed ? { ...piMcpForm(form.name, parsed), name: form.name } : form, others);
  const nameError = formError === 'name' || formError === 'nameTaken' ? formError : null;
  const canSave = !saving && (mode === 'json' ? Boolean(parsed) && !nameError : !formError);
  const fieldError = (field: string) => (formError === field ? t(key(`piMcp.invalid.${field}`)) : undefined);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial) || (mode === 'json' && json !== jsonStart) || base !== entry;
  const guard = useUnsavedGuard(dirty && !saving);

  const switchMode = (next: Mode) => {
    if (next === mode) return;
    if (next === 'json') {
      const text = JSON.stringify(piMcpEntry(form, base), null, 2);
      setJson(text);
      setJsonStart(text);
    } else {
      if (!parsed) return;
      setBase(parsed);
      setForm(piMcpForm(form.name, parsed));
    }
    setMode(next);
  };

  const save = async () => {
    const next = mode === 'json' ? parsed : piMcpEntry(form, base);
    if (!next) return;
    setSaving(true);
    try {
      if (await onSubmit(form.name, next)) guard.leave();
    } finally {
      setSaving(false);
    }
  };

  const mono = { autoCapitalize: 'none', autoCorrect: false, className: 'font-mono' } as const;
  // env and headers may hold tokens (the backend serves them as stored): hidden until asked, like the raw file.
  const [revealed, setRevealed] = useState(false);
  const hidden = (value: string) => (!revealed && value.trim() !== '' ? (
    <View className="flex-row items-center gap-2 rounded-md border border-separator-border px-3 py-2">
      <Text variant="body-2" className="flex-1 text-text-secondary">{t('cliSettings.rawHiddenTitle')}</Text>
      <Button size="sm" variant="outline" onPress={() => setRevealed(true)}><ButtonText>{t('cliSettings.reveal')}</ButtonText></Button>
    </View>
  ) : null);

  return (
    <View className="gap-4">
      <Tabs value={mode} onValueChange={(next) => switchMode(next === 'json' ? 'json' : 'form')}>
        <TabsTrigger value="form" className="flex-1" disabled={mode === 'json' && !parsed}>
          <TabsTriggerText>{t('piMcp.modeForm')}</TabsTriggerText>
        </TabsTrigger>
        <TabsTrigger value="json" className="flex-1" disabled={mode === 'form' && formError !== null && formError !== 'name' && formError !== 'nameTaken'}>
          <TabsTriggerText>JSON</TabsTriggerText>
        </TabsTrigger>
      </Tabs>
      <Field label={t('piMcp.name')} hint={nameError && form.name !== '' ? undefined : t('piMcp.nameHint')} error={nameError && form.name !== '' ? t(key(`piMcp.invalid.${nameError}`)) : undefined}>
        <Input>
          <InputField value={form.name} onChangeText={(value) => update({ name: value })} accessibilityLabel={t('piMcp.name')} placeholder="my-server" {...mono} />
        </Input>
      </Field>
      {mode === 'json' ? (
        <Field label={t('piMcp.json')} hint={parsed ? t('piMcp.jsonHint') : undefined} error={parsed ? undefined : t('piMcp.jsonInvalid')}>
          {hidden(json) ?? (
            <Textarea className="min-h-80">
              <TextareaInput value={json} onChangeText={setJson} accessibilityLabel={t('piMcp.json')} spellCheck={false} {...mono} className="font-mono text-xs" />
            </Textarea>
          )}
        </Field>
      ) : (
        <>
          <View className="flex-row flex-wrap gap-3">
            <Field label={t('piMcp.transport')}>
              <SelectMenu<PiMcpTransport>
                label={t('piMcp.transport')}
                value={form.transport}
                options={[{ id: 'stdio', label: t('piMcp.transportStdio') }, { id: 'http', label: t('piMcp.transportHttp') }]}
                onChange={(transport) => update({ transport })}
              />
            </Field>
            <Field label={t('piMcp.exposureLabel')}>
              <SelectMenu
                label={t('piMcp.exposureLabel')}
                value={form.exposure}
                options={PI_MCP_EXPOSURES.map((item) => ({ id: item, label: t(key(`piMcp.exposure.${item}`)) }))}
                onChange={(exposure) => update({ exposure })}
              />
            </Field>
          </View>
          {form.transport === 'stdio' ? (
            <>
              <Field label={t('piMcp.command')} hint={fieldError('command') ? undefined : t('piMcp.commandHint')} error={form.command !== '' ? fieldError('command') : undefined}>
                <Input>
                  <InputField value={form.command} onChangeText={(command) => update({ command })} accessibilityLabel={t('piMcp.command')} placeholder="npx" {...mono} />
                </Input>
              </Field>
              <Field label={t('piMcp.args')} hint={t('piMcp.argsHint')}>
                <Textarea>
                  <TextareaInput value={form.args} onChangeText={(args) => update({ args })} accessibilityLabel={t('piMcp.args')} spellCheck={false} {...mono} className="font-mono text-xs" />
                </Textarea>
              </Field>
              {/* Values may hold credentials: they are shown as stored, as on the desktop, since `${VAR}` references are the norm. */}
              <Field label={t('piMcp.env')} hint={fieldError('env') ? undefined : t('piMcp.keyValueHint')} error={fieldError('env')}>
                {hidden(form.env) ?? (
                  <Textarea>
                    <TextareaInput value={form.env} onChangeText={(env) => update({ env })} accessibilityLabel={t('piMcp.env')} placeholder="API_KEY=..." spellCheck={false} {...mono} className="font-mono text-xs" />
                  </Textarea>
                )}
              </Field>
              <Field label={t('piMcp.cwd')}>
                <Input>
                  <InputField value={form.cwd} onChangeText={(cwd) => update({ cwd })} accessibilityLabel={t('piMcp.cwd')} {...mono} />
                </Input>
              </Field>
            </>
          ) : (
            <>
              <Field label="URL" error={form.url !== '' ? fieldError('url') : undefined}>
                <Input>
                  <InputField value={form.url} onChangeText={(url) => update({ url })} accessibilityLabel="URL" placeholder="https://example.com/mcp" keyboardType="url" {...mono} />
                </Input>
              </Field>
              <Field label={t('piMcp.headers')} hint={fieldError('headers') ? undefined : t('piMcp.keyValueHint')} error={fieldError('headers')}>
                {hidden(form.headers) ?? (
                  <Textarea>
                    <TextareaInput value={form.headers} onChangeText={(headers) => update({ headers })} accessibilityLabel={t('piMcp.headers')} placeholder="Authorization=Bearer ${TOKEN}" spellCheck={false} {...mono} className="font-mono text-xs" />
                  </Textarea>
                )}
              </Field>
            </>
          )}
          <Field label={t('piMcp.description')}>
            <Input>
              <InputField value={form.description} onChangeText={(description) => update({ description })} accessibilityLabel={t('piMcp.description')} />
            </Input>
          </Field>
          <Field label={t('piMcp.timeout')} error={fieldError('timeout')}>
            <Input>
              <InputField value={form.timeout} onChangeText={(timeout) => update({ timeout })} accessibilityLabel={t('piMcp.timeout')} placeholder="60" keyboardType="numeric" inputMode="decimal" />
            </Input>
          </Field>
          <Text variant="body-2" className="text-text-secondary">{t('piMcp.advancedHint')}</Text>
        </>
      )}
      <Button isDisabled={!canSave} onPress={() => { void save(); }}>
        <ButtonText>{saving ? t('settingsPage.saving') : t('common.save')}</ButtonText>
      </Button>
      {guard.dialog}
    </View>
  );
}
