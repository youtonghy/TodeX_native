import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import type { DshPluginConfigId, PiPluginConfigId, V2ApiClient } from '@todex/protocol/v2';
import { useT, type MessageKey } from '../../i18n';
import { DSH_PLUGIN_PAGES, DshPluginConfigEditor } from '../../session/dshPlugins';
import { PiPluginConfigEditor, knownPiPluginByConfig } from '../../session/piPlugins';
import { useStore } from '../../session/store';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Button, ButtonText } from '../ui/button';
import { Text } from '../ui/text';
import { PiSubagentTemplatesSection } from './pi-subagent-templates';
import { FieldGroups, LoadError, Loading, PathLine, usePiModels, useUnsavedGuard } from './plugin-parts';
import { SettingsFieldModels } from './settings-field';

/*
 * A known plugin's settings page, pushed from the Plugins section (the
 * desktop shows it in place of the plugin list). Saved through its Save
 * button; leaving with unsaved edits asks first.
 */

const key = (value: string): MessageKey => value as MessageKey;

function SaveButton({ canSave, saving, onPress }: { canSave: boolean; saving: boolean; onPress: () => void }) {
  const t = useT();
  return (
    <Button isDisabled={!canSave} onPress={onPress}>
      <ButtonText>{saving ? t('settingsPage.saving') : t('common.save')}</ButtonText>
    </Button>
  );
}

/** One Pi extension's configuration file; the subagents page also lists its templates. */
export function PiPluginConfigView({ api, config, title, provider }: { api: () => V2ApiClient | null; config: PiPluginConfigId; title: string; provider: string }) {
  const t = useT();
  const notify = useNotify();
  const editor = useMemo(() => new PiPluginConfigEditor(config, api, notify), [api, config, notify]);
  const state = useStore(editor.state);
  const models = usePiModels(api);
  const guard = useUnsavedGuard(editor.dirty(state));
  useEffect(() => { void editor.load(); }, [editor]);

  const { doc } = state;
  const prefix = `piPlugins.${config}`;
  const known = knownPiPluginByConfig(config);
  const body = () => {
    if (state.loadError) return <LoadError title={t('piPlugins.readFailed')} error={state.loadError} onRetry={() => { void editor.load(); }} />;
    if (!doc) return <Loading label={t('piPlugins.reading')} />;
    return (
      <>
        <PathLine path={doc.path} />
        {doc.parseError ? <Notice status="warning" title={t('piPlugins.pageParseError')} description={doc.parseError} /> : null}
        {!doc.exists ? <Notice title={t('piPlugins.pageMissing')} /> : null}
        {config === 'mcp-adapter' ? <Notice title={t('piPlugins.mcp-adapter.serversHint')} /> : null}
        {doc.settings ? (
          <SettingsFieldModels.Provider value={models}>
            <FieldGroups groups={editor.page.groups} prefix={prefix} draft={state.draft} onChange={(update) => editor.setDraft(update)} />
          </SettingsFieldModels.Provider>
        ) : null}
        <Text variant="body-2" className="text-text-secondary">{t('piPlugins.pageApplies')}</Text>
        {doc.settings ? <SaveButton canSave={editor.canSave(state)} saving={state.saving} onPress={() => { void editor.save(title); }} /> : null}
      </>
    );
  };
  return (
    <View className="gap-5">
      {known ? <Text variant="body-2" className="text-text-secondary">{t(key(`piPlugins.summary.${known.slug}`))}</Text> : null}
      {body()}
      {/* Templates are saved one by one in their own editor, apart from this page's Save. */}
      {config === 'subagents' ? <PiSubagentTemplatesSection api={api} provider={provider} /> : null}
      {guard.dialog}
    </View>
  );
}

/** One DeepSeek Harness plugin's composed settings. */
export function DshPluginConfigView({ api, id }: { api: () => V2ApiClient | null; id: DshPluginConfigId }) {
  const t = useT();
  const notify = useNotify();
  const editor = useMemo(() => new DshPluginConfigEditor(id, api, notify), [api, id, notify]);
  const state = useStore(editor.state);
  const guard = useUnsavedGuard(editor.dirty(state));
  useEffect(() => { void editor.load(); }, [editor]);

  const { doc } = state;
  const prefix = `dshPlugins.${id}`;
  return (
    <View className="gap-5">
      <Text variant="body-2" className="text-text-secondary">{t(key(`${prefix}.summary`))}</Text>
      {state.loadError ? <LoadError title={t('dshPlugins.readFailed')} error={state.loadError} onRetry={() => { void editor.load(); }} /> : null}
      {!state.loadError && !doc ? <Loading label={t('dshPlugins.reading')} /> : null}
      {doc ? (
        <>
          {doc.overridden ? <Notice status="warning" title={t('dshPlugins.pageOverridden')} /> : null}
          <FieldGroups groups={DSH_PLUGIN_PAGES[id].groups} prefix={prefix} draft={state.draft} onChange={(update) => editor.setDraft(update)} />
          <Text variant="body-2" className="text-text-secondary">{t('dshPlugins.pageApplies')}</Text>
          <SaveButton canSave={editor.canSave(state)} saving={state.saving} onPress={() => { void editor.save(); }} />
        </>
      ) : null}
      {guard.dialog}
    </View>
  );
}
