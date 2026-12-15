import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Keyboard, Pressable, Text, View } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotionPreference } from '@todex/beui/beui/hooks/use-reduced-motion';
import { Overlay } from '@todex/beui/beui/primitives/overlay';
import { Check, Divider } from '@todex/beui/premium/blocks/model-picker/model-row';
import { PickerHeader } from '@todex/beui/premium/blocks/model-picker/picker-header';
import { PickerSheet } from '@todex/beui/premium/blocks/model-picker/picker-sheet';
import { useT } from '../../i18n';

/** Matches PickerSheet's 320 ms slide + buffer so the overlay unmounts cleanly before native pickers open. */
const CLOSE_MS = 350;
const RADIO_SETTLE_MS = 180;
const ROW_ESTIMATE = 56;
const ROW_DESC_ESTIMATE = 68;
const BOTTOM_PAD = 24;

export type ComposerSheetOption<T extends string = string> = {
  id: T;
  label: string;
  description?: string;
  icon?: ReactNode;
  disabled?: boolean;
};

/**
 * Single-choice or action sheet for composer toolbar controls, matching
 * `ModelSheet` (`Overlay` + `PickerSheet` + `PickerHeader`). Dismisses the
 * keyboard on open and fits its content height up to the sheet's full height,
 * scrolling smoothly for long lists (such as agents).
 */
export function ComposerOptionSheet<T extends string>({
  isOpen,
  onOpenChange,
  title,
  options,
  value,
  onSelect,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  options: readonly ComposerSheetOption<T>[];
  /** When defined, rows behave as a radio group and check the matching option. */
  value?: T | null;
  onSelect: (id: T) => void;
}) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const reduce = useReducedMotionPreference();
  const [present, setPresent] = useState(isOpen);
  if (isOpen && !present) setPresent(true);

  const key = `${title}:${options.length}`;
  const [measured, setMeasured] = useState<{ key: string; height: number }>({ key: '', height: 0 });
  const pendingActionRef = useRef<(() => void) | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
  }, []);

  useEffect(() => {
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (isOpen) {
      pendingActionRef.current = null;
      Keyboard.dismiss();
      return;
    }
    if (!present) return;
    const timer = setTimeout(() => {
      setPresent(false);
    }, reduce ? 0 : CLOSE_MS);
    return () => clearTimeout(timer);
  }, [isOpen, present, reduce]);

  useEffect(() => {
    if (present || !pendingActionRef.current) return;
    const pending = pendingActionRef.current;
    pendingActionRef.current = null;
    // Run after React commits unmounting the Overlay so native pickers never race its modal window on iOS.
    const frame = requestAnimationFrame(pending);
    return () => cancelAnimationFrame(frame);
  }, [present]);

  if (!present) return null;

  const radio = value !== undefined;
  const hasIcons = options.some((item) => item.icon != null);
  const inset = hasIcons ? 64 : 16;
  const paddingBottom = insets.bottom + BOTTOM_PAD;
  const rowEstimate = options.some((item) => Boolean(item.description)) ? ROW_DESC_ESTIMATE : ROW_ESTIMATE;
  const fit = (measured.key === key ? measured.height : 0) || options.length * rowEstimate + paddingBottom + 8;

  return (
    <Overlay visible onRequestClose={() => onOpenChange(false)}>
      <PickerSheet
        open={isOpen}
        onClose={() => onOpenChange(false)}
        closeLabel={t('common.close')}
        topInset={insets.top}
        reduce={reduce}
        fit={fit}
        header={
          <PickerHeader
            title={title}
            back={false}
            backLabel={t('common.back')}
            closeLabel={t('common.close')}
            onPress={() => onOpenChange(false)}
            reduce={reduce}
          />
        }
      >
        <ScrollView
          bounces={false}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom }}
        >
          <View
            className="px-4 pt-1"
            onLayout={(e) => {
              const height = Math.ceil(e.nativeEvent.layout.height) + paddingBottom;
              setMeasured((prev) => (prev.key === key && Math.abs(prev.height - height) <= 2 ? prev : { key, height }));
            }}
          >
            <View
              accessibilityRole={radio ? 'radiogroup' : 'menu'}
              className="overflow-hidden rounded-3xl bg-surface"
            >
              {options.map((option, index) => {
                const selected = radio && option.id === value;
                return (
                  <View key={option.id}>
                    {index > 0 ? <Divider inset={inset} /> : null}
                    <Pressable
                      disabled={option.disabled}
                      accessibilityRole={radio ? 'radio' : 'button'}
                      accessibilityState={radio ? { selected, disabled: option.disabled } : { disabled: option.disabled }}
                      accessibilityLabel={option.description ? `${option.label}, ${option.description}` : option.label}
                      onPress={() => {
                        if (option.disabled) return;
                        if (radio) {
                          onSelect(option.id);
                          if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
                          if (reduce) {
                            onOpenChange(false);
                          } else {
                            settleTimerRef.current = setTimeout(() => {
                              settleTimerRef.current = null;
                              onOpenChange(false);
                            }, RADIO_SETTLE_MS);
                          }
                          return;
                        }
                        // Defer action callbacks (e.g. iOS photo/file pickers) until the Overlay unmounts.
                        pendingActionRef.current = () => onSelect(option.id);
                        onOpenChange(false);
                      }}
                      className={`min-h-14 flex-row items-center gap-3 px-4 py-3 active:bg-foreground/5 ${option.disabled ? 'opacity-50' : ''}`}
                    >
                      {hasIcons ? (
                        <View className="size-9 items-center justify-center rounded-full border border-border bg-background">
                          {option.icon}
                        </View>
                      ) : null}
                      <View className="min-w-0 flex-1 gap-0.5">
                        <Text maxFontSizeMultiplier={2} numberOfLines={1} className="text-base font-medium text-foreground">
                          {option.label}
                        </Text>
                        {option.description ? (
                          <Text maxFontSizeMultiplier={2} numberOfLines={2} className="text-xs text-muted">
                            {option.description}
                          </Text>
                        ) : null}
                      </View>
                      {radio ? <Check on={selected} reduce={reduce} /> : null}
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </View>
        </ScrollView>
      </PickerSheet>
    </Overlay>
  );
}
