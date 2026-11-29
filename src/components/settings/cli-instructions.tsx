import type { CliSettingsProvider, V2ApiClient } from '@todex/protocol/v2';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { CliInstructions, cliDisplayName, fileName } from '../../session/cliSettings';
import { useStore } from '../../session/store';
import { Field } from '../field';
import { Icon } from '../icon';
import { ListGroup, ListGroupItem } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { SelectMenu } from './select-menu';
import { Button } from '@todex/beui/beui/components/button';
import { Spinner } from '../spinner';
import { Text } from '../text';
import { Input } from '@todex/beui/beui/components/input';
import { TextArea } from '../text-area';

/** Select id for "the file keeps its own text". */
const OWN = '__own';

/**
 * A CLI's global instruction file (CLAUDE.md / AGENTS.md) and the preset it
 * may follow (the desktop's `CliInstructionsPanel`).
 */
export function CliInstructionsEditor({ provider, api }: { provider: CliSettingsProvider; api: () => V2ApiClient | null }) {
  const t = useT();
  const notify = useNotify();
  const model = useMemo(() => new CliInstructions(provider, api, notify), [provider, api, notify]);
  const state = useStore(model.state);
  const [newName, setNewName] = useState<string | null>(null);
  useEffect(() => { void model.load(); }, [model]);

  const { doc, presets, loadError, draft, busy, pendingPreset } = state;
  if (loadError) {
    return (
      <Notice status="danger" title={t('cliInstructions.readFailed')} description={loadError}>
        <View className="flex-row">
          <Button size="sm" variant="secondary" onPress={() => { void model.load(); }}>{t('cliSettings.retry')}</Button>
        </View>
      </Notice>
    );
  }
  if (!doc) return <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={t('cliInstructions.reading')} /></View>;

  const file = fileName(doc.path);
  const preset = model.preset(state);
  const editingPreset = model.editingPreset(state);
  const pending = pendingPreset ? presets.find((item) => item.id === pendingPreset) : undefined;
  const others = preset ? preset.usedBy.map(cliDisplayName).join(', ') : '';
  const trimmedName = newName?.trim() ?? '';

  return (
    <View className="gap-4">
      <Text size="sm" className="font-mono text-muted" numberOfLines={2} selectable>{doc.path}</Text>
      {doc.overridePath ? <Notice status="warning" title={t('cliInstructions.overrideTitle')} description={t('cliInstructions.overrideHint', { path: doc.overridePath, file })} /> : null}

      <ListGroup>
        <ListGroupItem
          title={t('cliInstructions.source')}
          wrapSuffix
          suffix={(
            <SelectMenu
              label={t('cliInstructions.source')}
              value={pendingPreset ?? doc.presetId ?? OWN}
              isDisabled={busy}
              options={[{ id: OWN, label: t('cliInstructions.sourceOwn') }, ...presets.map((item) => ({ id: item.id, label: item.name }))]}
              onChange={(next) => model.chooseSource(next === OWN ? null : next)}
            />
          )}
        />
        {!doc.presetId && newName === null ? (
          <ListGroupItem
            prefix={<Icon name="add" size={18} className="text-muted" />}
            title={t('cliInstructions.saveAsPreset')}
            disabled={busy}
            onPress={() => setNewName('')}
          />
        ) : null}
      </ListGroup>

      {newName !== null ? (
        <View className="gap-2">
          <Field label={t('cliInstructions.presetName')}>
            <Input value={newName} onChangeText={setNewName} accessibilityLabel={t('cliInstructions.presetName')} autoFocus />
          </Field>
          <View className="flex-row gap-2">
            <Button size="sm" disabled={busy || trimmedName === ''} onPress={() => { void model.saveAsPreset(trimmedName).then((created) => { if (created) setNewName(null); }); }}>{t('cliInstructions.createAndFollow')}</Button>
            <Button size="sm" variant="secondary" onPress={() => setNewName(null)}>{t('common.cancel')}</Button>
          </View>
        </View>
      ) : null}

      {pending ? (
        <Notice status="warning" title={t('cliInstructions.confirmTitle', { name: pending.name, file })} description={t('cliInstructions.confirmHint')}>
          <View className="flex-row flex-wrap gap-2">
            <Button size="sm" variant="destructive" disabled={busy} onPress={() => { void model.applySource(pending.id); }}>{t('cliInstructions.confirmReplace')}</Button>
            <Button size="sm" variant="secondary" onPress={() => model.cancelPending()}>{t('common.cancel')}</Button>
          </View>
        </Notice>
      ) : null}

      {doc.drifted && preset ? (
        <Notice status="warning" title={t('cliInstructions.driftedTitle', { name: preset.name })} description={t('cliInstructions.driftedHint', { file })}>
          <View className="flex-row flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={busy} onPress={() => { void model.applySource(preset.id); }}>{t('cliInstructions.overwrite')}</Button>
            <Button size="sm" variant="secondary" disabled={busy} onPress={() => { void model.applySource(null); }}>{t('cliInstructions.keepOwn')}</Button>
          </View>
        </Notice>
      ) : null}

      <Text size="sm" className="text-muted">
        {editingPreset && preset
          ? t('cliInstructions.editingPreset', { name: preset.name, names: others })
          : doc.exists ? t('cliInstructions.ownHint', { file }) : t('cliInstructions.missingHint', { file })}
      </Text>
      <TextArea readOnly={doc.drifted} className="h-96" value={draft} onChangeText={(next) => model.setDraft(next)} accessibilityLabel={editingPreset && preset ? preset.name : file} autoCapitalize="none" autoCorrect={false} inputClassName="font-mono text-sm" />
      <Button disabled={!model.canSave(state)} onPress={() => { void model.save(); }}>{busy ? t('settingsPage.saving') : t('common.save')}</Button>
    </View>
  );
}
