import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { PiSubagentTemplateSummary, V2ApiClient } from '@todex/protocol/v2';
import { useT, type MessageKey } from '../../i18n';
import {
  PI_SUBAGENT_TEMPLATE_FILE,
  PI_SUBAGENT_TEMPLATE_GROUPS,
  PiSubagentTemplateEditor,
  PiSubagentTemplates,
} from '../../session/piSubagentTemplates';
import { useStore } from '../../session/store';
import { Field } from '../field';
import { Icon } from '../icon';
import { ListGroup } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Switch } from '../ui/switch';
import { Tabs, TabsTrigger, TabsTriggerText } from '../ui/tabs';
import { Text } from '../ui/text';
import { Textarea, TextareaInput } from '../ui/textarea';
import { ConfirmDialog, FieldGroups, LoadError, Loading, PathLine, usePiModels, useLoadOnFocus, useUnsavedGuard } from './plugin-parts';
import { SettingsSection } from './section';
import { SettingsFieldModels } from './settings-field';

/*
 * The `@tintinweb/pi-subagents` templates (the desktop's
 * `PiSubagentTemplates.tsx`): the list on the subagents plugin page, and the
 * editor, pushed as its own screen, with a form view and a source view.
 */

const key = (value: string): MessageKey => value as MessageKey;
const PREFIX = 'piSubagentTemplates';

const openEditor = (provider: string, file?: string) =>
  router.push({ pathname: '/settings/cli/[provider]/subagent-template', params: file ? { provider, file } : { provider } });

/** Built-in agents and custom templates, on the subagents plugin page. Hidden on a backend without template management. */
export function PiSubagentTemplatesSection({ api, provider }: { api: () => V2ApiClient | null; provider: string }) {
  const t = useT();
  const notify = useNotify();
  const templates = useMemo(() => new PiSubagentTemplates(api, notify), [api, notify]);
  const { list, loadError, unsupported, busy } = useStore(templates.state);
  const [confirm, setConfirm] = useState<string | null>(null);
  // Back from the editor, the list shows what it saved.
  useLoadOnFocus(useCallback(() => { void templates.load(); }, [templates]));

  if (unsupported) return null;
  const action = (
    <Button size="sm" variant="secondary" isDisabled={!list} onPress={() => openEditor(provider)}>
      <Icon name="add" size={16} className="text-text-primary" />
      <ButtonText>{t('piSubagentTemplates.create')}</ButtonText>
    </Button>
  );
  const content = () => {
    if (loadError) return <LoadError title={t('piPlugins.readFailed')} error={loadError} onRetry={() => { void templates.load(); }} />;
    if (!list) return <Loading label={t('piPlugins.reading')} />;
    return (
      <>
        <PathLine path={list.dir} />
        <ListGroup>
          {list.builtIns.map((builtIn) => (
            <View key={builtIn.name} className="gap-1 px-4 py-3">
              <View className="flex-row items-center gap-2">
                <Text variant="body-2" weight="medium" className="shrink font-mono" numberOfLines={1}>{builtIn.name}</Text>
                <Tag>{t('piSubagentTemplates.builtIn')}</Tag>
                <View className="flex-1" />
                <Switch
                  value={builtIn.state !== 'disabled'}
                  disabled={builtIn.state === 'overridden' || Boolean(busy)}
                  accessibilityLabel={t('piPlugins.enable', { name: builtIn.name })}
                  onValueChange={(enabled) => { void templates.setBuiltIn(builtIn.name, enabled); }}
                />
              </View>
              <Text variant="body-2" className="text-text-secondary">
                {builtIn.state === 'overridden'
                  ? t('piSubagentTemplates.overriddenBy', { file: `${builtIn.file ?? builtIn.name}.md` })
                  : t(key(`piSubagentTemplates.builtInSummary.${builtIn.name}`))}
              </Text>
            </View>
          ))}
          {list.templates.map((template) => (
            <TemplateRow
              key={template.file}
              template={template}
              busy={Boolean(busy)}
              onEdit={() => openEditor(provider, template.file)}
              onDelete={() => setConfirm(template.file)}
              onToggle={(enabled) => { void templates.setEnabled(template, enabled); }}
            />
          ))}
        </ListGroup>
        {list.templates.length === 0 ? <Text variant="body-2" className="text-text-secondary">{t('piSubagentTemplates.empty')}</Text> : null}
      </>
    );
  };
  return (
    <SettingsSection title={t('piSubagentTemplates.title')} hint={t('piSubagentTemplates.description')} action={action}>
      {content()}
      <ConfirmDialog
        isOpen={Boolean(confirm)}
        title={t('piSubagentTemplates.deleteTitle')}
        description={confirm ? t('piSubagentTemplates.deleteBody', { name: `${confirm}.md` }) : undefined}
        confirmLabel={t('piSubagentTemplates.delete')}
        danger
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm) void templates.remove(confirm);
          setConfirm(null);
        }}
      />
    </SettingsSection>
  );
}

function TemplateRow({ template, busy, onEdit, onDelete, onToggle }: {
  template: PiSubagentTemplateSummary;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: (enabled: boolean) => void;
}) {
  const t = useT();
  const label = template.displayName ?? template.name;
  const description = template.parseError ?? template.description;
  return (
    <View className="gap-1.5 px-4 py-3">
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text variant="body-2" weight="medium" numberOfLines={1}>{label}</Text>
          <Text variant="caption-1" className="font-mono text-text-secondary" numberOfLines={1}>{template.file}.md</Text>
        </View>
        <Switch
          value={template.enabled}
          disabled={Boolean(template.parseError) || busy}
          accessibilityLabel={t('piPlugins.enable', { name: template.file })}
          onValueChange={onToggle}
        />
      </View>
      {description ? <Text variant="body-2" className="text-text-secondary" numberOfLines={3}>{description}</Text> : null}
      <View className="flex-row flex-wrap items-center gap-1.5">
        {template.parseError ? <Tag tone="warning">{t('piSubagentTemplates.parseError')}</Tag> : null}
        {template.overridesBuiltIn ? <Tag tone="accent">{t('piSubagentTemplates.overridesBuiltIn')}</Tag> : null}
        {template.model ? <Tag>{template.model}</Tag> : null}
        <View className="flex-1" />
        <Button size="icon" variant="ghost" accessibilityLabel={t('piSubagentTemplates.editOf', { name: template.file })} onPress={onEdit}>
          <Icon name="create-outline" size={18} className="text-text-secondary" />
        </Button>
        <Button size="icon" variant="ghost" accessibilityLabel={t('piSubagentTemplates.deleteOf', { name: template.file })} isDisabled={busy} onPress={onDelete}>
          <Icon name="trash-outline" size={18} className="text-text-secondary" />
        </Button>
      </View>
    </View>
  );
}

/** One template's editor; `file` unset creates a new one. */
export function PiSubagentTemplateEditorView({ api, file }: { api: () => V2ApiClient | null; file?: string }) {
  const t = useT();
  const notify = useNotify();
  const editor = useMemo(() => new PiSubagentTemplateEditor(file, api, notify), [api, file, notify]);
  const state = useStore(editor.state);
  const models = usePiModels(api);
  const guard = useUnsavedGuard(editor.unsaved(state));
  useEffect(() => { void editor.load(); }, [editor]);

  if (state.loadError) return <LoadError title={t('piPlugins.readFailed')} error={state.loadError} onRetry={() => { void editor.load(); }} />;
  if (state.file && !state.doc) return <Loading label={t('piPlugins.reading')} />;

  const creating = !state.file;
  const parseError = state.doc?.parseError;
  const fileInvalid = creating && state.fileName !== '' && !PI_SUBAGENT_TEMPLATE_FILE.test(state.fileName);
  const formDirty = editor.formDirty(state);
  const sourceDirty = editor.sourceDirty(state);

  return (
    <View className="gap-5">
      <Text variant="body-2" className="text-text-secondary">{t('piSubagentTemplates.editorHint')}</Text>
      {state.doc ? <PathLine path={state.doc.path} /> : null}
      {creating ? (
        <Field label={t('piSubagentTemplates.fileName')} hint={t('piSubagentTemplates.fileNameHint')} error={fileInvalid ? t('piSubagentTemplates.fileNameHint') : undefined}>
          <Input isInvalid={fileInvalid}>
            <InputField
              value={state.fileName}
              onChangeText={(fileName) => editor.update((current) => ({ ...current, fileName: fileName.trim() }))}
              accessibilityLabel={t('piSubagentTemplates.fileName')}
              placeholder="auditor"
              autoCapitalize="none"
              autoCorrect={false}
              className="font-mono"
            />
          </Input>
        </Field>
      ) : null}
      {parseError ? <Notice status="warning" title={t('piSubagentTemplates.parseErrorTitle')} description={parseError} /> : null}
      {/* Each view saves its own edits; switching waits until they are saved or undone. */}
      <Tabs value={state.mode} onValueChange={(mode) => editor.update((current) => ({ ...current, mode: mode === 'source' ? 'source' : 'form' }))}>
        <TabsTrigger value="form" className="flex-1" disabled={Boolean(parseError) || (state.mode === 'source' && sourceDirty)}>
          <TabsTriggerText>{t('piSubagentTemplates.formView')}</TabsTriggerText>
        </TabsTrigger>
        <TabsTrigger value="source" className="flex-1" disabled={state.mode === 'form' && formDirty}>
          <TabsTriggerText>{t('piSubagentTemplates.sourceView')}</TabsTriggerText>
        </TabsTrigger>
      </Tabs>
      {state.mode === 'form' ? (
        <>
          <SettingsFieldModels.Provider value={models}>
            <FieldGroups
              groups={PI_SUBAGENT_TEMPLATE_GROUPS}
              prefix={PREFIX}
              draft={state.draft}
              onChange={(update) => editor.update((current) => ({ ...current, draft: update(current.draft) }))}
            />
          </SettingsFieldModels.Provider>
          <SettingsSection title={t('piSubagentTemplates.prompt')} hint={t('piSubagentTemplates.promptHint')}>
            <Textarea className="min-h-48">
              <TextareaInput
                value={state.body}
                onChangeText={(body) => editor.update((current) => ({ ...current, body }))}
                accessibilityLabel={t('piSubagentTemplates.prompt')}
                placeholder={t('piSubagentTemplates.promptPlaceholder')}
              />
            </Textarea>
          </SettingsSection>
          <Text variant="body-2" className="text-text-secondary">{t('piSubagentTemplates.formHint')}</Text>
        </>
      ) : (
        <Field hint={t('piSubagentTemplates.sourceHint')}>
          <Textarea className="min-h-96">
            <TextareaInput
              value={state.source}
              onChangeText={(source) => editor.update((current) => ({ ...current, source }))}
              accessibilityLabel={t('piSubagentTemplates.sourceView')}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              className="font-mono text-xs"
            />
          </Textarea>
        </Field>
      )}
      <Button isDisabled={!editor.canSave(state)} onPress={() => { void editor.save(); }}>
        <ButtonText>{state.saving ? t('settingsPage.saving') : t('common.save')}</ButtonText>
      </Button>
      {guard.dialog}
    </View>
  );
}
