import { isConflictError } from '@todex/protocol/connectionError';
import type { InstructionPreset } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Dialog } from '../../../components/dialog';
import { Field } from '../../../components/field';
import { Icon, iconSource } from '../../../components/icon';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import { Notice } from '../../../components/notice';
import { useNotify } from '../../../components/notify';
import { BackendGate, BackendScopeRow, usePanelBackend, type PanelBackend } from '../../../components/settings/backend-scope';
import { useT } from '../../../i18n';
import { cliDisplayName, presetSyncNotices } from '../../../session/cliSettings';
import { Button } from '../../../components/beui/beui/components/button';
import { Spinner } from '../../../components/spinner';
import { Text } from '../../../components/text';
import { Input } from '../../../components/beui/beui/components/input';
import { TextArea } from '../../../components/text-area';

/** Selection of a preset not created yet. */
const NEW = '__new';

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** The global instruction presets CLIs can follow (the desktop's `InstructionPresetsModal`). */
export default function InstructionPresetsScreen() {
  const backend = usePanelBackend();
  return <PresetsEditor key={backend.profile?.id} backend={backend} />;
}

function PresetsEditor({ backend }: { backend: PanelBackend }) {
  const t = useT();
  const notify = useNotify();
  const { api, open } = backend;
  const [presets, setPresets] = useState<InstructionPreset[]>();
  const [loadError, setLoadError] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const current = presets?.find((item) => item.id === selected);
  const isNew = selected === NEW;
  const dirty = isNew ? name.trim() !== '' || text !== '' : Boolean(current) && (name !== current?.name || text !== current?.text);

  const select = (id: string | undefined, list = presets ?? []) => {
    const preset = list.find((item) => item.id === id);
    setSelected(id);
    setName(preset?.name ?? '');
    setText(preset?.text ?? '');
  };

  const load = useCallback(async () => {
    setLoadError(undefined);
    const client = api();
    if (!client) return undefined;
    try {
      const { presets: list } = await client.listInstructionPresets();
      setPresets(list);
      return list;
    } catch (error) {
      setLoadError(errorText(error, t('instructionPresets.readFailed')));
      return undefined;
    }
  }, [api, t]);

  // The screen remounts per backend (`key`), so this only loads.
  useEffect(() => {
    const client = open ? api() : null;
    if (!client) return;
    let current = true;
    client.listInstructionPresets().then(
      ({ presets: list }) => { if (current) setPresets(list); },
      (error: unknown) => { if (current) setLoadError(errorText(error, t('instructionPresets.readFailed'))); },
    );
    return () => { current = false; };
  }, [api, open, t]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      if (isConflictError(error)) {
        // Someone else edited the preset: take theirs in, keep the typed text.
        await load();
        notify({ status: 'warning', title: t('cliInstructions.conflict') });
      } else {
        notify({ status: 'danger', title: errorText(error, t('cliInstructions.saveFailed')) });
      }
    } finally {
      setBusy(false);
    }
  };

  const save = () => run(async () => {
    const client = api();
    if (!client) return;
    const trimmed = name.trim();
    if (isNew) {
      const created = await client.createInstructionPreset(trimmed, text);
      select(created.id, await load());
      notify({ status: 'success', title: t('cliInstructions.presetCreated', { name: created.name }) });
    } else if (current) {
      const { preset, sync } = await client.updateInstructionPreset(current.id, current.revision, trimmed, text);
      select(preset.id, await load());
      presetSyncNotices(preset.name, sync).forEach(notify);
    }
  });

  const remove = () => run(async () => {
    const client = api();
    if (!client || !current) return;
    await client.deleteInstructionPreset(current.id);
    await load();
    select(undefined);
    notify({ status: 'success', title: t('instructionPresets.deleted', { name: current.name }) });
  });

  const editing = isNew || current;
  return (
    <>
      <Stack.Screen options={{ title: t('instructionPresets.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <Text size="sm" className="text-muted">{t('instructionPresets.description')}</Text>
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          {loadError ? (
            <Notice status="danger" title={t('instructionPresets.readFailed')} description={loadError}>
              <View className="flex-row">
                <Button size="sm" variant="secondary" onPress={() => { void load(); }}>{t('cliSettings.retry')}</Button>
              </View>
            </Notice>
          ) : !presets ? (
            <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={t('instructionPresets.reading')} /></View>
          ) : editing ? (
            <View className="gap-4">
              <Field label={t('cliInstructions.presetName')}>
                <Input value={name} onChangeText={setName} accessibilityLabel={t('cliInstructions.presetName')} autoFocus={isNew} />
              </Field>
              {current ? (
                <Text size="sm" className="text-muted">
                  {current.usedBy.length > 0
                    ? t('instructionPresets.usedBy', { names: current.usedBy.map(cliDisplayName).join(', ') })
                    : t('instructionPresets.notUsed')}
                </Text>
              ) : null}
              <TextArea className="h-96" value={text} onChangeText={setText} accessibilityLabel={t('instructionPresets.content')} autoCapitalize="none" autoCorrect={false} inputClassName="font-mono text-sm" />
              <View className="flex-row flex-wrap gap-2">
                <Button disabled={busy || !dirty || name.trim() === ''} onPress={() => { void save(); }}>{isNew ? t('instructionPresets.create') : t('common.save')}</Button>
                <Button variant="secondary" disabled={busy} onPress={() => select(undefined)}>{t('common.close')}</Button>
                {current ? (
                  <Button variant="outline" className="ml-auto" labelClassName="text-destructive" disabled={busy} onPress={() => setConfirmDelete(true)}>{t('common.delete')}</Button>
                ) : null}
              </View>
            </View>
          ) : (
            <>
              {presets.length ? (
                <ListGroup>
                  {presets.map((item) => (
                    <ListGroupItem
                      key={item.id}
                      title={item.name}
                      description={item.usedBy.length > 0 ? item.usedBy.map(cliDisplayName).join(', ') : t('instructionPresets.unused')}
                      onPress={() => select(item.id)}
                      suffix={<Icon name="chevron-forward" size={16} className="text-muted" />}
                    />
                  ))}
                </ListGroup>
              ) : <Notice title={t('instructionPresets.emptyTitle')} description={t('instructionPresets.emptyHint')} />}
              <Button variant="outline" onPress={() => select(NEW)} startIcon={iconSource('add')}>{t('instructionPresets.new')}</Button>
            </>
          )}
        </BackendGate>
      </ScrollView>

      <Dialog
        isOpen={confirmDelete && Boolean(current)}
        onClose={() => setConfirmDelete(false)}
        title={t('instructionPresets.confirmDelete', { name: current?.name ?? '' })}
        description={t('instructionPresets.confirmDeleteHint')}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirmDelete(false)}>{t('common.cancel')}</Button>
            <Button variant="destructive" size="sm" onPress={() => { setConfirmDelete(false); void remove(); }}>{t('common.delete')}</Button>
          </>
        }
      />
    </>
  );
}
