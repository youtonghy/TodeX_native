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
import { iconSource } from '../icon';
import { ListGroup } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { ConfirmDialog, FieldGroups, LoadError, Loading, PathLine, usePiModels, useLoadOnFocus, useUnsavedGuard } from './plugin-parts';
import { SettingsSection } from './section';
import { SettingsFieldModels } from './settings-field';
import { Button } from '@todex/beui/beui/components/button';
import { Switch } from '@todex/beui/beui/components/switch';
import { Text } from '../text';
import { Input } from '@todex/beui/beui/components/input';
import { TextArea } from '../text-area';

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
    <Button size="sm" variant="secondary" disabled={!list} onPress={() => openEditor(provider)} startIcon={iconSource('add')}>{t('piSubagentTemplates.create')}</Button>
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
                <Text size="sm" className="shrink font-mono font-medium" numberOfLines={1}>{builtIn.name}</Text>
                <Tag>{t('piSubagentTemplates.builtIn')}</Tag>
                <View className="flex-1" />
                <Switch checked={builtIn.state !== 'disabled'} disabled={builtIn.state === 'overridden' || Boolean(busy)} accessibilityLabel={t('piPlugins.enable', { name: builtIn.name })} onCheckedChange={(enabled) => { void templates.setBuiltIn(builtIn.name, enabled); }} />
              </View>
              <Text size="sm" className="text-muted">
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
        {list.templates.length === 0 ? <Text size="sm" className="text-muted">{t('piSubagentTemplates.empty')}</Text> : null}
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
          <Text size="sm" className="font-medium" numberOfLines={1}>{label}</Text>
          <Text size="xs" className="font-mono text-muted" numberOfLines={1}>{template.file}.md</Text>
        </View>
        <Switch checked={template.enabled} disabled={Boolean(template.parseError) || busy} accessibilityLabel={t('piPlugins.enable', { name: template.file })} onCheckedChange={onToggle} />
      </View>
      {description ? <Text size="sm" className="text-muted" numberOfLines={3}>{description}</Text> : null}
      <View className="flex-row flex-wrap items-center gap-1.5">
        {template.parseError ? <Tag tone="warning">{t('piSubagentTemplates.parseError')}</Tag> : null}
        {template.overridesBuiltIn ? <Tag tone="accent">{t('piSubagentTemplates.overridesBuiltIn')}</Tag> : null}
        {template.model ? <Tag>{template.model}</Tag> : null}
        <View className="flex-1" />
        <Button size="icon" variant="ghost" accessibilityLabel={t('piSubagentTemplates.editOf', { name: template.file })} onPress={onEdit} icon={iconSource('create-outline')} />
        <Button size="icon" variant="ghost" accessibilityLabel={t('piSubagentTemplates.deleteOf', { name: template.file })} disabled={busy} onPress={onDelete} icon={iconSource('trash-outline')} />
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
      <Text size="sm" className="text-muted">{t('piSubagentTemplates.editorHint')}</Text>
      {state.doc ? <PathLine path={state.doc.path} /> : null}
      {creating ? (
        <Field label={t('piSubagentTemplates.fileName')} hint={t('piSubagentTemplates.fileNameHint')} error={fileInvalid ? t('piSubagentTemplates.fileNameHint') : undefined}>
          <Input error={fileInvalid} value={state.fileName} onChangeText={(fileName) => editor.update((current) => ({ ...current, fileName: fileName.trim() }))} accessibilityLabel={t('piSubagentTemplates.fileName')} placeholder="auditor" autoCapitalize="none" autoCorrect={false} classNames={{ input: "font-mono" }} />
        </Field>
      ) : null}
      {parseError ? <Notice status="warning" title={t('piSubagentTemplates.parseErrorTitle')} description={parseError} /> : null}
      {/* Each view saves its own edits; switching waits until they are saved or undone. */}
      <Tabs value={state.mode} onValueChange={(mode) => editor.update((current) => ({ ...current, mode: mode === 'source' ? 'source' : 'form' }))} variant="segment">
        <TabsList>
          <TabsTrigger value="form" className="flex-1" disabled={Boolean(parseError) || (state.mode === 'source' && sourceDirty)}>
            {t('piSubagentTemplates.formView')}
          </TabsTrigger>
          <TabsTrigger value="source" className="flex-1" disabled={state.mode === 'form' && formDirty}>
            {t('piSubagentTemplates.sourceView')}
          </TabsTrigger>
        </TabsList>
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
            <TextArea className="min-h-48" value={state.body} onChangeText={(body) => editor.update((current) => ({ ...current, body }))} accessibilityLabel={t('piSubagentTemplates.prompt')} placeholder={t('piSubagentTemplates.promptPlaceholder')} />
          </SettingsSection>
          <Text size="sm" className="text-muted">{t('piSubagentTemplates.formHint')}</Text>
        </>
      ) : (
        <Field hint={t('piSubagentTemplates.sourceHint')}>
          <TextArea className="min-h-96" value={state.source} onChangeText={(source) => editor.update((current) => ({ ...current, source }))} accessibilityLabel={t('piSubagentTemplates.sourceView')} autoCapitalize="none" autoCorrect={false} spellCheck={false} inputClassName="font-mono text-xs" />
        </Field>
      )}
      <Button disabled={!editor.canSave(state)} onPress={() => { void editor.save(); }}>{state.saving ? t('settingsPage.saving') : t('common.save')}</Button>
      {guard.dialog}
    </View>
  );
}
