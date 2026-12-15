import { Fragment, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { Menu, MenuAnchor, MenuContent, MenuItem, useMenu } from '@todex/beui/beui/components/menu';
import { useT } from '../../i18n';
import {
  BUILTIN_KEY_MAP,
  resolveCustomKeyPayload,
  type BuiltinTerminalKey,
  type CustomTerminalKey,
  type TerminalKeybarConfig,
} from '../../session/terminalKeybar';
import { Icon, iconSource, type IconName } from '../icon';
import { Spinner } from '../spinner';
import { Text } from '../text';
import { useThemeColors } from '../use-theme-colors';

const RIPPLE = Platform.OS === 'android';
const LONG_PRESS_DELAY_MS = 350;
const REPEAT_INTERVAL_MS = 70;

export type TerminalKeybarProps = {
  config: TerminalKeybarConfig;
  ctrl: boolean;
  alt: boolean;
  onToggleCtrl: () => void;
  onToggleAlt: () => void;
  onSendModified: (data: string) => void;
  onSendRaw: (data: string) => void;
  onPaste: () => void;
  onPickPhotos: () => void;
  onPickClipboardImage: () => void;
  onClear: () => void;
  onToggleFind: () => void;
  onHideKeyboard?: () => void;
  canPasteImages: boolean;
  running: boolean;
  uploading?: boolean;
  keyboardOpen?: boolean;
  /** Preview mode for Settings: renders all rows/keys (including image) and invokes `onPreviewPress` instead of running actions. */
  preview?: boolean;
  onPreviewPress?: (label: string) => void;
};

type ResolvedItem =
  | { kind: 'builtin'; key: BuiltinTerminalKey }
  | { kind: 'custom'; key: CustomTerminalKey };

function Keycap({
  label,
  a11y,
  icon,
  active = false,
  disabled = false,
  loading = false,
  expanded,
  repeatable = false,
  onPress,
}: {
  label?: string;
  a11y: string;
  icon?: IconName;
  active?: boolean;
  disabled?: boolean;
  loading?: boolean;
  expanded?: boolean;
  repeatable?: boolean;
  onPress: () => void;
}) {
  const [surface] = useThemeColors(['surface']);
  const onPressRef = useRef(onPress);
  useLayoutEffect(() => {
    onPressRef.current = onPress;
  });
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const repeatedRef = useRef(false);

  const stopRepeat = () => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => stopRepeat, []);

  return (
    <Pressable
      disabled={disabled}
      hitSlop={{ top: 4, bottom: 4 }}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      accessibilityState={{
        disabled,
        selected: active,
        ...(expanded !== undefined ? { expanded } : {}),
      }}
      delayLongPress={LONG_PRESS_DELAY_MS}
      android_ripple={RIPPLE && !disabled ? { color: surface, borderless: false } : undefined}
      onPress={() => {
        if (repeatedRef.current) {
          repeatedRef.current = false;
          return;
        }
        onPressRef.current();
      }}
      onLongPress={repeatable && !disabled ? () => {
        stopRepeat();
        repeatedRef.current = true;
        onPressRef.current();
        timerRef.current = setInterval(() => {
          onPressRef.current();
        }, REPEAT_INTERVAL_MS);
      } : undefined}
      onPressOut={() => {
        stopRepeat();
        repeatedRef.current = false;
      }}
      className={`h-8 min-w-9 flex-row items-center justify-center gap-1 rounded-lg border px-2.5 ${
        active
          ? 'border-primary bg-primary'
          : 'border-border bg-surface'
      } ${disabled ? 'opacity-40' : RIPPLE ? '' : 'active:opacity-70'}`}
    >
      {loading ? (
        <Spinner size="small" />
      ) : icon ? (
        <Icon name={icon} size={14} className={active ? 'text-on-primary' : 'text-foreground'} />
      ) : null}
      {label ? (
        <Text
          size="xs"
          numberOfLines={1}
          className={`font-medium ${active ? 'text-on-primary' : 'text-foreground'}`}
        >
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

function ImageMenuAnchor({
  label,
  a11y,
  disabled,
  uploading,
}: {
  label: string;
  a11y: string;
  disabled: boolean;
  uploading: boolean;
}) {
  const { open, setOpen } = useMenu();
  return (
    <MenuAnchor>
      <Keycap
        label={label}
        a11y={a11y}
        icon="image"
        disabled={disabled || uploading}
        loading={uploading}
        expanded={open}
        onPress={() => setOpen(!open)}
      />
    </MenuAnchor>
  );
}

/**
 * Multi-row customizable quick-action bar for the terminal.
 *
 * Used both live inside `TerminalPane` and in `preview` mode on the Settings
 * customization screen so layout edits match runtime rendering identically.
 */
export function TerminalKeybar({
  config,
  ctrl,
  alt,
  onToggleCtrl,
  onToggleAlt,
  onSendModified,
  onSendRaw,
  onPaste,
  onPickPhotos,
  onPickClipboardImage,
  onClear,
  onToggleFind,
  onHideKeyboard,
  canPasteImages,
  running,
  uploading = false,
  keyboardOpen = false,
  preview = false,
  onPreviewPress,
}: TerminalKeybarProps) {
  const t = useT();
  const customMap = useMemo(
    () => new Map(config.customKeys.map((item) => [item.id, item])),
    [config.customKeys],
  );

  const resolvedRows = useMemo(() => {
    const mapped = config.rows.map((row) => {
      const items: ResolvedItem[] = [];
      for (const id of row) {
        const builtin = BUILTIN_KEY_MAP.get(id);
        if (builtin) {
          if (builtin.id === 'image' && !canPasteImages && !preview) continue;
          items.push({ kind: 'builtin', key: builtin });
          continue;
        }
        const custom = customMap.get(id);
        if (custom) items.push({ kind: 'custom', key: custom });
      }
      return items;
    });
    return preview ? mapped : mapped.filter((row) => row.length > 0);
  }, [config.rows, customMap, canPasteImages, preview]);

  const showHideButton = !preview && keyboardOpen && Boolean(onHideKeyboard);
  if (!preview && resolvedRows.length === 0 && !showHideButton) {
    return null;
  }

  const renderBuiltin = (key: BuiltinTerminalKey) => {
    const label = key.labelKey ? t(key.labelKey) : (key.label ?? '');
    const a11y = key.a11yKey ? t(key.a11yKey) : label;

    if (key.kind === 'modifier') {
      const active = key.modifier === 'ctrl' ? ctrl : alt;
      const toggle = key.modifier === 'ctrl' ? onToggleCtrl : onToggleAlt;
      return (
        <Keycap
          key={key.id}
          label={label}
          a11y={a11y}
          active={active}
          onPress={() => {
            if (preview) {
              toggle();
              onPreviewPress?.(label);
              return;
            }
            toggle();
          }}
        />
      );
    }

    if (key.kind === 'action') {
      if (key.action === 'image') {
        if (preview) {
          return (
            <Keycap
              key={key.id}
              label={label}
              a11y={a11y}
              icon={key.icon}
              onPress={() => onPreviewPress?.(label)}
            />
          );
        }
        return (
          <Menu key={key.id}>
            <ImageMenuAnchor label={label} a11y={a11y} disabled={!running} uploading={uploading} />
            <MenuContent align="start" width={208}>
              <MenuItem icon={iconSource('images-outline')} onSelect={onPickPhotos}>{t('chat.attachPhotos')}</MenuItem>
              <MenuItem icon={iconSource('clipboard-outline')} onSelect={onPickClipboardImage}>{t('chat.attachClipboard')}</MenuItem>
            </MenuContent>
          </Menu>
        );
      }

      const disabled = !preview && key.action === 'paste' && !running;
      const handleAction = () => {
        if (preview) {
          onPreviewPress?.(label);
          return;
        }
        if (key.action === 'paste') onPaste();
        else if (key.action === 'clear') onClear();
        else if (key.action === 'find') onToggleFind();
      };

      return (
        <Keycap
          key={key.id}
          label={label}
          a11y={a11y}
          icon={key.icon}
          disabled={disabled}
          onPress={handleAction}
        />
      );
    }

    const bytes = key.data ?? '';
    return (
      <Keycap
        key={key.id}
        label={label}
        a11y={a11y}
        repeatable={!preview && key.repeatable}
        onPress={() => {
          if (preview) {
            onPreviewPress?.(label);
            return;
          }
          if (key.kind === 'bytes') onSendModified(bytes);
          else onSendRaw(bytes);
        }}
      />
    );
  };

  const renderCustom = (key: CustomTerminalKey) => (
    <Keycap
      key={key.id}
      label={key.label}
      a11y={key.label}
      onPress={() => {
        if (preview) {
          onPreviewPress?.(key.label);
          return;
        }
        onSendRaw(resolveCustomKeyPayload(key));
      }}
    />
  );

  return (
    <View className="flex-row items-stretch border-t border-border bg-background">
      <View className="min-w-0 flex-1">
        {resolvedRows.map((row, rowIndex) => (
          <Fragment key={rowIndex}>
            {rowIndex > 0 ? <View className="h-px bg-border" /> : null}
            {row.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="always"
                contentContainerClassName="items-center gap-1.5 px-2 py-1"
              >
                {row.map((item) => (item.kind === 'builtin' ? renderBuiltin(item.key) : renderCustom(item.key)))}
              </ScrollView>
            ) : (
              <View className="h-10 justify-center px-3">
                <Text size="xs" className="text-muted">{t('terminalKeybar.emptyRow')}</Text>
              </View>
            )}
          </Fragment>
        ))}
      </View>
      {showHideButton ? (
        <View className="justify-center border-l border-border px-1">
          <Button
            size="icon"
            variant="ghost"
            accessibilityLabel={t('workbench.hideKeyboard')}
            onPress={onHideKeyboard}
            icon={iconSource('keyboard-hide')}
          />
        </View>
      ) : null}
    </View>
  );
}
