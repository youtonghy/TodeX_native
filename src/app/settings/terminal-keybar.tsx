import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { Input } from '@todex/beui/beui/components/input';
import { Menu, MenuContent, MenuItem } from '@todex/beui/beui/components/menu';
import { Switch } from '@todex/beui/beui/components/switch';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { BottomSheet, BottomSheetScrollView, BottomSheetTitle } from '../../components/bottom-sheet';
import { Dialog } from '../../components/dialog';
import { Field } from '../../components/field';
import { Icon, iconSource } from '../../components/icon';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { MenuButton } from '../../components/menu-button';
import { SettingsSection } from '../../components/settings/section';
import { Text } from '../../components/text';
import { TerminalKeybar } from '../../components/workbench/terminal-keybar';
import { useT, type MessageKey } from '../../i18n';
import {
  BUILTIN_KEY_MAP,
  BUILTIN_TERMINAL_KEYS,
  TERMINAL_KEYBAR_MAX_CUSTOM_KEYS,
  TERMINAL_KEYBAR_MAX_DATA_LEN,
  TERMINAL_KEYBAR_MAX_LABEL_LEN,
  TERMINAL_KEYBAR_MAX_ROWS,
  terminalKeybar,
  useTerminalKeybar,
  type BuiltinTerminalKey,
  type CustomTerminalKey,
  type KeybarCategory,
  type TerminalKeybarPresetId,
} from '../../session/terminalKeybar';

type PickerTab = KeybarCategory | 'custom';

const PICKER_TABS: readonly { id: PickerTab; labelKey: MessageKey }[] = [
  { id: 'control', labelKey: 'terminalKeybar.catControl' },
  { id: 'combo', labelKey: 'terminalKeybar.catCombo' },
  { id: 'symbol', labelKey: 'terminalKeybar.catSymbol' },
  { id: 'action', labelKey: 'terminalKeybar.catAction' },
  { id: 'custom', labelKey: 'terminalKeybar.catCustom' },
];

const PICKER_SNAP_POINTS = ['75%'];

type CustomEditorState =
  | { mode: 'create'; targetRow: number; returnPicker: boolean }
  | { mode: 'edit'; item: CustomTerminalKey; returnPickerRow: number | null };

function KeyBadge({ label, icon }: { label?: string; icon?: BuiltinTerminalKey['icon'] }) {
  return (
    <View className="h-7 min-w-10 flex-row items-center justify-center gap-1 rounded-md border border-border bg-surface px-2">
      {icon ? <Icon name={icon} size={13} className="text-foreground" /> : null}
      {label ? <Text size="xs" numberOfLines={1} className="font-mono font-medium">{label}</Text> : null}
    </View>
  );
}

/**
 * Settings → Terminal quick bar: live multi-row preview, keyboard auto-hide
 * toggle, layout presets, per-row ordering & cross-row movement, categorized
 * built-in key picker, and custom text/escape key editor.
 */
export default function TerminalKeybarSettingsScreen() {
  const t = useT();
  const config = useTerminalKeybar();

  const [previewCtrl, setPreviewCtrl] = useState(false);
  const [previewAlt, setPreviewAlt] = useState(false);
  const [previewTap, setPreviewTap] = useState('');

  const [pickingRow, setPickingRow] = useState<number | null>(null);
  const [pickerTab, setPickerTab] = useState<PickerTab>('control');

  const [editor, setEditor] = useState<CustomEditorState | null>(null);
  const [labelInput, setLabelInput] = useState('');
  const [dataInput, setDataInput] = useState('');
  const [appendEnter, setAppendEnter] = useState(false);
  const [parseEscapes, setParseEscapes] = useState(false);
  const [labelError, setLabelError] = useState('');
  const [dataError, setDataError] = useState('');

  const [confirmReset, setConfirmReset] = useState(false);

  const customMap = useMemo(
    () => new Map(config.customKeys.map((item) => [item.id, item])),
    [config.customKeys],
  );

  const builtinByCategory = useMemo(() => {
    const groups: Record<KeybarCategory, BuiltinTerminalKey[]> = {
      control: [],
      combo: [],
      symbol: [],
      action: [],
    };
    for (const item of BUILTIN_TERMINAL_KEYS) {
      groups[item.category].push(item);
    }
    return groups;
  }, []);

  const describeKey = (keyId: string): {
    badge: string;
    icon?: BuiltinTerminalKey['icon'];
    title: string;
    description?: string;
    custom?: CustomTerminalKey;
  } => {
    const builtin = BUILTIN_KEY_MAP.get(keyId);
    if (builtin) {
      const badge = builtin.labelKey ? t(builtin.labelKey) : (builtin.label ?? '');
      const title = builtin.a11yKey ? t(builtin.a11yKey) : badge;
      const categoryKey = PICKER_TABS.find((tab) => tab.id === builtin.category)?.labelKey;
      const description = title === badge
        ? (categoryKey ? t(categoryKey) : undefined)
        : (categoryKey ? `${badge} · ${t(categoryKey)}` : badge);
      return { badge, icon: builtin.icon, title, description };
    }
    const custom = customMap.get(keyId);
    if (custom) {
      return {
        badge: custom.label,
        title: custom.label,
        description: `${custom.data}${custom.appendEnter ? ' ⏎' : ''}`,
        custom,
      };
    }
    return { badge: keyId, title: keyId };
  };

  const openCreateCustom = (targetRow: number, returnPicker: boolean) => {
    setPickingRow(null);
    setLabelInput('');
    setDataInput('');
    setAppendEnter(false);
    setParseEscapes(false);
    setLabelError('');
    setDataError('');
    setEditor({ mode: 'create', targetRow, returnPicker });
  };

  const openEditCustom = (item: CustomTerminalKey, returnPickerRow: number | null) => {
    setPickingRow(null);
    setLabelInput(item.label);
    setDataInput(item.data);
    setAppendEnter(item.appendEnter === true);
    setParseEscapes(item.parseEscapes === true);
    setLabelError('');
    setDataError('');
    setEditor({ mode: 'edit', item, returnPickerRow });
  };

  const closeEditor = (restorePickerRow: number | null) => {
    setEditor(null);
    if (restorePickerRow !== null) {
      setPickingRow(restorePickerRow);
    }
  };

  const submitCustom = () => {
    if (!editor) return;
    const trimmedLabel = labelInput.trim();
    const nextLabelError = trimmedLabel ? '' : t('terminalKeybar.customLabelRequired');
    const nextDataError = dataInput ? '' : t('terminalKeybar.customDataRequired');
    setLabelError(nextLabelError);
    setDataError(nextDataError);
    if (nextLabelError || nextDataError) return;

    const payload = {
      label: trimmedLabel,
      data: dataInput,
      appendEnter,
      parseEscapes,
    };

    if (editor.mode === 'create') {
      terminalKeybar.addCustomKey(payload, editor.targetRow);
      closeEditor(editor.returnPicker ? editor.targetRow : null);
    } else {
      terminalKeybar.updateCustomKey(editor.item.id, payload);
      closeEditor(editor.returnPickerRow);
    }
  };

  const activePickerRowKeys = pickingRow !== null ? (config.rows[pickingRow] ?? []) : [];
  const noop = () => {};
  const presetItems: { id: TerminalKeybarPresetId; label: string }[] = [
    { id: 'single', label: t('terminalKeybar.presetSingle') },
    { id: 'double', label: t('terminalKeybar.presetDouble') },
    { id: 'vim-tmux', label: t('terminalKeybar.presetVimTmux') },
  ];

  return (
    <>
      <Stack.Screen
        options={{
          title: t('settingsPage.terminalKeybar'),
          headerRight: () => (
            <Button className="self-center" size="sm" variant="ghost" onPress={() => setConfirmReset(true)}>
              {t('home.reset')}
            </Button>
          ),
        }}
      />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-5 p-4 pb-12">
        <SettingsSection
          title={t('terminalKeybar.previewTitle')}
          action={previewTap ? <Text size="xs" className="text-primary">{t('terminalKeybar.previewTapped', { label: previewTap })}</Text> : undefined}
        >
          <View className="overflow-hidden rounded-2xl border border-border bg-background">
            <View className="bg-surface/40 px-3 py-2.5">
              <Text size="xs" className="font-mono text-muted">
                {`~/project $ ${previewCtrl ? 'C-' : ''}${previewAlt ? 'M-' : ''}_`}
              </Text>
            </View>
            <TerminalKeybar
              config={config}
              ctrl={previewCtrl}
              alt={previewAlt}
              onToggleCtrl={() => setPreviewCtrl((value) => !value)}
              onToggleAlt={() => setPreviewAlt((value) => !value)}
              onSendModified={noop}
              onSendRaw={noop}
              onPaste={noop}
              onPickPhotos={noop}
              onPickClipboardImage={noop}
              onClear={noop}
              onToggleFind={noop}
              canPasteImages
              running
              preview
              onPreviewPress={(label) => {
                setPreviewTap(label);
                if (label !== 'Ctrl' && label !== 'Alt') {
                  setPreviewCtrl(false);
                  setPreviewAlt(false);
                }
              }}
            />
          </View>
        </SettingsSection>

        <SettingsSection title={t('terminalKeybar.behaviorTitle')}>
          <ListGroup>
            <ListGroupItem
              title={t('terminalKeybar.autoHide')}
              description={t('terminalKeybar.autoHideHint')}
              suffix={(
                <Switch
                  accessibilityLabel={t('terminalKeybar.autoHide')}
                  checked={config.autoHideWhenKeyboardClosed}
                  onCheckedChange={(enabled) => terminalKeybar.setAutoHide(enabled)}
                />
              )}
            />
          </ListGroup>
          <View className="flex-row flex-wrap gap-2 pt-1">
            {presetItems.map((preset) => (
              <Button
                key={preset.id}
                size="sm"
                variant="outline"
                onPress={() => terminalKeybar.applyPreset(preset.id)}
              >
                {preset.label}
              </Button>
            ))}
          </View>
        </SettingsSection>

        {config.rows.map((row, rowIndex) => (
          <SettingsSection
            key={rowIndex}
            title={t('terminalKeybar.rowTitle', { index: rowIndex + 1 })}
            action={(
              <View className="flex-row items-center gap-0.5">
                <Text size="xs" className="mr-1 text-muted">{t('terminalKeybar.rowCount', { count: row.length })}</Text>
                {config.rows.length > 1 ? (
                  <>
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={rowIndex === 0}
                      accessibilityLabel={t('terminalKeybar.moveRowUp', { index: rowIndex + 1 })}
                      onPress={() => terminalKeybar.moveRow(rowIndex, -1)}
                      icon={iconSource('arrow-up')}
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      disabled={rowIndex === config.rows.length - 1}
                      accessibilityLabel={t('terminalKeybar.moveRowDown', { index: rowIndex + 1 })}
                      onPress={() => terminalKeybar.moveRow(rowIndex, 1)}
                      icon={iconSource('arrow-down')}
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      accessibilityLabel={t('terminalKeybar.removeRow', { index: rowIndex + 1 })}
                      onPress={() => terminalKeybar.removeRow(rowIndex)}
                      icon={iconSource('trash-outline')}
                    />
                  </>
                ) : null}
              </View>
            )}
          >
            <ListGroup>
              {row.length === 0 ? (
                <ListGroupItem title={t('terminalKeybar.rowEmptyHint')} />
              ) : row.map((keyId, keyIndex) => {
                const info = describeKey(keyId);
                const hasOverflow = config.rows.length > 1 || Boolean(info.custom);
                return (
                  <ListGroupItem
                    key={keyId}
                    truncate
                    prefix={<KeyBadge label={info.badge} icon={info.icon} />}
                    title={info.title}
                    description={info.description}
                    suffix={(
                      <View className="flex-row items-center">
                        <Button
                          size="icon"
                          variant="ghost"
                          disabled={keyIndex === 0}
                          accessibilityLabel={t('terminalKeybar.moveKeyUp', { label: info.title })}
                          onPress={() => terminalKeybar.moveKey(rowIndex, keyIndex, -1)}
                          icon={iconSource('arrow-up')}
                        />
                        <Button
                          size="icon"
                          variant="ghost"
                          disabled={keyIndex === row.length - 1}
                          accessibilityLabel={t('terminalKeybar.moveKeyDown', { label: info.title })}
                          onPress={() => terminalKeybar.moveKey(rowIndex, keyIndex, 1)}
                          icon={iconSource('arrow-down')}
                        />
                        {hasOverflow ? (
                          <Menu>
                            <MenuButton
                              size="icon"
                              variant="ghost"
                              accessibilityLabel={t('terminalKeybar.keyActions', { label: info.title })}
                              icon={iconSource('ellipsis-horizontal')}
                            />
                            <MenuContent align="end" width={200}>
                              {info.custom ? (
                                <MenuItem
                                  icon={iconSource('create-outline')}
                                  onSelect={() => openEditCustom(info.custom!, null)}
                                >
                                  {t('terminalKeybar.customEdit')}
                                </MenuItem>
                              ) : null}
                              {config.rows.map((_, targetRow) => (
                                targetRow !== rowIndex ? (
                                  <MenuItem
                                    key={targetRow}
                                    icon={iconSource('swap-vertical-outline')}
                                    onSelect={() => terminalKeybar.moveKeyToRow(rowIndex, keyIndex, targetRow)}
                                  >
                                    {t('terminalKeybar.moveToRow', { index: targetRow + 1 })}
                                  </MenuItem>
                                ) : null
                              ))}
                              <MenuItem
                                destructive
                                icon={iconSource('close')}
                                onSelect={() => terminalKeybar.removeKey(rowIndex, keyIndex)}
                              >
                                {t('terminalKeybar.removeKey', { label: info.title })}
                              </MenuItem>
                            </MenuContent>
                          </Menu>
                        ) : (
                          <Button
                            size="icon"
                            variant="ghost"
                            accessibilityLabel={t('terminalKeybar.removeKey', { label: info.title })}
                            onPress={() => terminalKeybar.removeKey(rowIndex, keyIndex)}
                            icon={iconSource('close')}
                          />
                        )}
                      </View>
                    )}
                  />
                );
              })}
              <ListGroupItem
                prefix={<Icon name="add" size={18} className="text-primary" />}
                title={t('terminalKeybar.addKey')}
                titleClassName="text-primary"
                onPress={() => {
                  setPickerTab('control');
                  setPickingRow(rowIndex);
                }}
              />
            </ListGroup>
          </SettingsSection>
        ))}

        {config.rows.length < TERMINAL_KEYBAR_MAX_ROWS ? (
          <Button variant="outline" startIcon={iconSource('add')} onPress={() => terminalKeybar.addRow()}>
            {t('terminalKeybar.addRow')}
          </Button>
        ) : null}
      </ScrollView>

      <BottomSheet
        isOpen={pickingRow !== null}
        onOpenChange={(open) => { if (!open) setPickingRow(null); }}
        snapPoints={PICKER_SNAP_POINTS}
        enableDynamicSizing={false}
        className="flex-1"
      >
        <BottomSheetTitle className="pb-1">
          {t('terminalKeybar.pickerTitle', { index: (pickingRow ?? 0) + 1 })}
        </BottomSheetTitle>
        <Tabs value={pickerTab} onValueChange={(next) => setPickerTab(next as PickerTab)} variant="segment">
          <TabsList>
            {PICKER_TABS.map((tab) => (
              <TabsTrigger key={tab.id} value={tab.id}>{t(tab.labelKey)}</TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <BottomSheetScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 12, paddingTop: 4, paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
        >
          {pickerTab !== 'custom' ? (
            <ListGroup>
              {builtinByCategory[pickerTab].map((item) => {
                const selected = activePickerRowKeys.includes(item.id);
                const badge = item.labelKey ? t(item.labelKey) : (item.label ?? '');
                const title = item.a11yKey ? t(item.a11yKey) : badge;
                return (
                  <ListGroupItem
                    key={item.id}
                    truncate
                    prefix={<KeyBadge label={badge} icon={item.icon} />}
                    title={title}
                    description={title !== badge ? badge : undefined}
                    suffix={selected ? <Icon name="checkmark" size={18} className="text-primary" /> : null}
                    onPress={() => {
                      if (pickingRow !== null) terminalKeybar.toggleKeyInRow(pickingRow, item.id);
                    }}
                  />
                );
              })}
            </ListGroup>
          ) : (
            <View className="gap-3">
              <Button
                variant="outline"
                startIcon={iconSource('add')}
                disabled={config.customKeys.length >= TERMINAL_KEYBAR_MAX_CUSTOM_KEYS}
                onPress={() => {
                  if (pickingRow !== null) openCreateCustom(pickingRow, true);
                }}
              >
                {t('terminalKeybar.customNew')}
              </Button>
              {config.customKeys.length >= TERMINAL_KEYBAR_MAX_CUSTOM_KEYS ? (
                <Text size="xs" className="px-1 text-muted">
                  {t('terminalKeybar.customLimitReached', { max: TERMINAL_KEYBAR_MAX_CUSTOM_KEYS })}
                </Text>
              ) : null}
              {config.customKeys.length === 0 ? (
                <Text size="sm" className="px-1 py-4 text-center text-muted">{t('terminalKeybar.customEmpty')}</Text>
              ) : (
                <ListGroup>
                  {config.customKeys.map((item) => {
                    const selected = activePickerRowKeys.includes(item.id);
                    return (
                      <ListGroupItem
                        key={item.id}
                        truncate
                        prefix={<KeyBadge label={item.label} />}
                        title={item.label}
                        description={`${item.data}${item.appendEnter ? ' ⏎' : ''}`}
                        onPress={() => {
                          if (pickingRow !== null) terminalKeybar.toggleKeyInRow(pickingRow, item.id);
                        }}
                        suffix={(
                          <View className="flex-row items-center gap-0.5">
                            {selected ? <Icon name="checkmark" size={18} className="mr-1 text-primary" /> : null}
                            <Button
                              size="icon"
                              variant="ghost"
                              accessibilityLabel={t('terminalKeybar.customEdit')}
                              onPress={() => openEditCustom(item, pickingRow)}
                              icon={iconSource('create-outline')}
                            />
                            <Button
                              size="icon"
                              variant="ghost"
                              accessibilityLabel={t('terminalKeybar.customDelete')}
                              onPress={() => terminalKeybar.deleteCustomKey(item.id)}
                              icon={iconSource('trash-outline')}
                            />
                          </View>
                        )}
                      />
                    );
                  })}
                </ListGroup>
              )}
            </View>
          )}
        </BottomSheetScrollView>
      </BottomSheet>

      <Dialog
        isOpen={editor !== null}
        onClose={() => closeEditor(editor ? (editor.mode === 'create' ? (editor.returnPicker ? editor.targetRow : null) : editor.returnPickerRow) : null)}
        title={editor?.mode === 'edit' ? t('terminalKeybar.customEditTitle') : t('terminalKeybar.customCreateTitle')}
        actions={(
          <>
            <Button
              variant="ghost"
              size="sm"
              onPress={() => closeEditor(editor ? (editor.mode === 'create' ? (editor.returnPicker ? editor.targetRow : null) : editor.returnPickerRow) : null)}
            >
              {t('common.cancel')}
            </Button>
            <Button size="sm" onPress={submitCustom}>{t('common.save')}</Button>
          </>
        )}
      >
        <View className="gap-3">
          <Field label={t('terminalKeybar.customLabel')} isRequired error={labelError}>
            <Input
              error={Boolean(labelError)}
              value={labelInput}
              onChangeText={(value) => {
                setLabelInput(value);
                if (labelError) setLabelError('');
              }}
              placeholder={t('terminalKeybar.customLabelPlaceholder')}
              accessibilityLabel={t('terminalKeybar.customLabel')}
              maxLength={TERMINAL_KEYBAR_MAX_LABEL_LEN}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </Field>
          <Field label={t('terminalKeybar.customData')} isRequired error={dataError}>
            <Input
              error={Boolean(dataError)}
              value={dataInput}
              onChangeText={(value) => {
                setDataInput(value);
                if (dataError) setDataError('');
              }}
              placeholder={t('terminalKeybar.customDataPlaceholder')}
              accessibilityLabel={t('terminalKeybar.customData')}
              maxLength={TERMINAL_KEYBAR_MAX_DATA_LEN}
              autoCapitalize="none"
              autoCorrect={false}
              classNames={{ input: 'font-mono' }}
            />
          </Field>
          <ListGroup>
            <ListGroupItem
              title={t('terminalKeybar.customAppendEnter')}
              suffix={(
                <Switch
                  accessibilityLabel={t('terminalKeybar.customAppendEnter')}
                  checked={appendEnter}
                  onCheckedChange={setAppendEnter}
                />
              )}
            />
            <ListGroupItem
              title={t('terminalKeybar.customParseEscapes')}
              description={t('terminalKeybar.customParseEscapesHint')}
              suffix={(
                <Switch
                  accessibilityLabel={t('terminalKeybar.customParseEscapes')}
                  checked={parseEscapes}
                  onCheckedChange={setParseEscapes}
                />
              )}
            />
          </ListGroup>
        </View>
      </Dialog>

      <Dialog
        isOpen={confirmReset}
        onClose={() => setConfirmReset(false)}
        title={t('terminalKeybar.resetConfirmTitle')}
        description={t('terminalKeybar.resetConfirmBody')}
        actions={(
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirmReset(false)}>{t('common.cancel')}</Button>
            <Button
              variant="destructive"
              size="sm"
              onPress={() => {
                setConfirmReset(false);
                terminalKeybar.reset();
              }}
            >
              {t('home.reset')}
            </Button>
          </>
        )}
      />
    </>
  );
}
