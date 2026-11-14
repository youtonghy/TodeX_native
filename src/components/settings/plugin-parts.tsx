import { useFocusEffect, usePreventRemove, router } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import type { V2ApiClient } from '@todex/protocol/v2';
import { useT, type MessageKey } from '../../i18n';
import { getAt, type FieldGroup, type SettingsObject, fieldId, setAt } from '../../session/cliSettings';
import { piModelChoices } from '../../session/piPlugins';
import { Dialog } from '../dialog';
import { Icon } from '../icon';
import { ListGroup } from '../list-group';
import { Notice } from '../notice';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { SettingsSection } from './section';
import { SettingsField } from './settings-field';

/*
 * Pieces the plugin, MCP and template screens share: loading and error
 * states, the install row, a confirmation dialog, the field groups of a
 * settings page, the Pi models its model fields offer, and the guard that
 * asks before leaving unsaved edits.
 */

const key = (value: string): MessageKey => value as MessageKey;

export function Loading({ label }: { label: string }) {
  return <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={label} /></View>;
}

export function LoadError({ title, error, onRetry }: { title: string; error: string; onRetry: () => void }) {
  const t = useT();
  return (
    <Notice status="danger" title={title} description={error}>
      <View className="flex-row">
        <Button size="sm" variant="secondary" onPress={onRetry}><ButtonText>{t('cliSettings.retry')}</ButtonText></Button>
      </View>
    </Notice>
  );
}

/** A path the page edits, selectable for copying. */
export function PathLine({ path }: { path: string }) {
  return <Text variant="caption-1" className="font-mono text-text-secondary" numberOfLines={2} selectable>{path}</Text>;
}

/** A source / spec input with its install button. */
export function InstallRow({ label, placeholder, actionLabel, value, onChange, onInstall, isDisabled }: {
  label: string;
  placeholder: string;
  actionLabel: string;
  value: string;
  onChange: (value: string) => void;
  onInstall: () => void;
  isDisabled?: boolean;
}) {
  return (
    <View className="flex-row items-center gap-2 px-4 py-3">
      <Input className="flex-1" isDisabled={isDisabled}>
        <InputField
          value={value}
          onChangeText={onChange}
          accessibilityLabel={label}
          placeholder={placeholder}
          autoCapitalize="none"
          autoCorrect={false}
          className="font-mono"
        />
      </Input>
      <Button size="sm" variant="secondary" isDisabled={isDisabled || !value.trim()} onPress={onInstall}>
        <Icon name="add" size={16} className="text-text-primary" />
        <ButtonText>{actionLabel}</ButtonText>
      </Button>
    </View>
  );
}

/** A yes / no question before an action; `danger` colours the confirm button. */
export function ConfirmDialog({ isOpen, title, description, confirmLabel, danger, onCancel, onConfirm }: {
  isOpen: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  return (
    <Dialog
      isOpen={isOpen}
      onClose={onCancel}
      title={title}
      description={description}
      actions={(
        <>
          <Button variant="ghost" size="sm" onPress={onCancel}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          <Button size="sm" variant={danger ? 'destructive' : 'default'} onPress={onConfirm}><ButtonText>{confirmLabel}</ButtonText></Button>
        </>
      )}
    />
  );
}

/** A settings page's field groups; labels from `<prefix>.group.*`, `<prefix>.field.*`. */
export function FieldGroups({ groups, prefix, draft, onChange }: {
  groups: readonly FieldGroup[];
  prefix: string;
  draft: SettingsObject;
  onChange: (update: (draft: SettingsObject) => SettingsObject) => void;
}) {
  const t = useT();
  return groups.map((group) => (
    <SettingsSection key={group.id} title={t(key(`${prefix}.group.${group.id}`))}>
      <ListGroup>
        {group.fields.map((field) => (
          <SettingsField
            key={fieldId(field.path)}
            field={field}
            keyPrefix={prefix}
            value={getAt(draft, field.path)}
            onChange={(value) => onChange((current) => setAt(current, field.path, value))}
          />
        ))}
      </ListGroup>
    </SettingsSection>
  ));
}

/**
 * The models Pi's model fields offer, read from Pi's `settings.json` (the
 * desktop takes them from the open settings form; here that form is another
 * screen, so the saved file is read). A failed read offers none: the current
 * value stays selectable.
 */
export function usePiModels(api: () => V2ApiClient | null): string[] {
  const [models, setModels] = useState<string[]>([]);
  useEffect(() => {
    const client = api();
    if (!client) return;
    let current = true;
    client.getCliSettings('pi').then(
      (doc) => { if (current) setModels(piModelChoices(doc.settings)); },
      () => { if (current) setModels([]); },
    );
    return () => { current = false; };
  }, [api]);
  return models;
}

/** Runs `load` each time the screen comes into focus (back from a pushed editor, too). */
export function useLoadOnFocus(load: () => void): void {
  useFocusEffect(useCallback(() => { load(); }, [load]));
}

/**
 * Asks before leaving a screen with unsaved edits (back button, swipe, or a
 * pushed route replacing it). Returns the dialog to render and `leave`, which
 * goes back without asking (after a save that closes the screen).
 */
export function useUnsavedGuard(dirty: boolean): { dialog: ReactNode; leave: () => void } {
  const t = useT();
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [leaving, setLeaving] = useState(false);
  const disable = usePreventRemove(dirty && !leaving, ({ repeat }) => setPending(() => repeat));
  const leave = useCallback(() => {
    setLeaving(true);
    disable();
    router.back();
  }, [disable]);
  const dialog = (
    <ConfirmDialog
      isOpen={pending !== null}
      title={t('cliSettings.pluginsUnsaved')}
      description={t('settingsPage.discardBody')}
      confirmLabel={t('settingsPage.discard')}
      danger
      onCancel={() => setPending(null)}
      onConfirm={() => {
        const repeat = pending;
        setPending(null);
        setLeaving(true);
        repeat?.();
      }}
    />
  );
  return { dialog, leave };
}
