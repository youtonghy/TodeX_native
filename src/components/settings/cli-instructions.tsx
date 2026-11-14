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
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { Textarea, TextareaInput } from '../ui/textarea';
import { SelectMenu } from './select-menu';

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
          <Button size="sm" variant="secondary" onPress={() => { void model.load(); }}><ButtonText>{t('cliSettings.retry')}</ButtonText></Button>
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
      <Text variant="body-2" className="font-mono text-text-secondary" numberOfLines={2} selectable>{doc.path}</Text>
      {doc.overridePath ? <Notice status="warning" title={t('cliInstructions.overrideTitle')} description={t('cliInstructions.overrideHint', { path: doc.overridePath, file })} /> : null}

      <ListGroup>
        <ListGroupItem
          title={t('cliInstructions.source')}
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
            prefix={<Icon name="add" size={18} className="text-text-secondary" />}
            title={t('cliInstructions.saveAsPreset')}
            disabled={busy}
            onPress={() => setNewName('')}
          />
        ) : null}
      </ListGroup>

      {newName !== null ? (
        <View className="gap-2">
          <Field label={t('cliInstructions.presetName')}>
            <Input>
              <InputField value={newName} onChangeText={setNewName} accessibilityLabel={t('cliInstructions.presetName')} autoFocus />
            </Input>
          </Field>
          <View className="flex-row gap-2">
            <Button size="sm" isDisabled={busy || trimmedName === ''} onPress={() => { void model.saveAsPreset(trimmedName).then((created) => { if (created) setNewName(null); }); }}>
              <ButtonText>{t('cliInstructions.createAndFollow')}</ButtonText>
            </Button>
            <Button size="sm" variant="secondary" onPress={() => setNewName(null)}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          </View>
        </View>
      ) : null}

      {pending ? (
        <Notice status="warning" title={t('cliInstructions.confirmTitle', { name: pending.name, file })} description={t('cliInstructions.confirmHint')}>
          <View className="flex-row flex-wrap gap-2">
            <Button size="sm" variant="destructive" isDisabled={busy} onPress={() => { void model.applySource(pending.id); }}><ButtonText>{t('cliInstructions.confirmReplace')}</ButtonText></Button>
            <Button size="sm" variant="secondary" onPress={() => model.cancelPending()}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          </View>
        </Notice>
      ) : null}

      {doc.drifted && preset ? (
        <Notice status="warning" title={t('cliInstructions.driftedTitle', { name: preset.name })} description={t('cliInstructions.driftedHint', { file })}>
          <View className="flex-row flex-wrap gap-2">
            <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => { void model.applySource(preset.id); }}><ButtonText>{t('cliInstructions.overwrite')}</ButtonText></Button>
            <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => { void model.applySource(null); }}><ButtonText>{t('cliInstructions.keepOwn')}</ButtonText></Button>
          </View>
        </Notice>
      ) : null}

      <Text variant="body-2" className="text-text-secondary">
        {editingPreset && preset
          ? t('cliInstructions.editingPreset', { name: preset.name, names: others })
          : doc.exists ? t('cliInstructions.ownHint', { file }) : t('cliInstructions.missingHint', { file })}
      </Text>
      <Textarea isReadOnly={doc.drifted} className="h-96">
        <TextareaInput
          value={draft}
          onChangeText={(next) => model.setDraft(next)}
          accessibilityLabel={editingPreset && preset ? preset.name : file}
          autoCapitalize="none"
          autoCorrect={false}
          className="font-mono text-sm"
        />
      </Textarea>
      <Button isDisabled={!model.canSave(state)} onPress={() => { void model.save(); }}>
        <ButtonText>{busy ? t('settingsPage.saving') : t('common.save')}</ButtonText>
      </Button>
    </View>
  );
}
