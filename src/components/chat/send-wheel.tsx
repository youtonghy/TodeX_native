import { useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useT } from '../../i18n';
import { useReducedMotionPreference } from '@todex/beui/beui/hooks/use-reduced-motion';
import { Overlay } from '@todex/beui/beui/primitives/overlay';
import { Icon, type IconName } from '../icon';
import { Text } from '../text';

export type SendWheelItem = {
  id: string;
  label: string;
  icon: IconName;
  /** Why it cannot be picked now, shown under its label. */
  reason?: string;
  /** Already chosen (the current send mode). */
  selected?: boolean;
};

/** Window coordinates of the send button. */
export type SendWheelAnchor = { x: number; y: number; width: number; height: number };

/** From the send button's centre to the near edge of each item. */
const RADIUS = 34;
/** Degrees from the right, counter-clockwise: the fan spans up and to the left. */
const ARC_START = 172;
const ARC_END = 96;

/**
 * The send button's wheel (the desktop's `RadialMenu`): ways to send fanned
 * out above and to the left of the button, opened by holding it. A touch
 * cannot carry over into the overlay, so an item is tapped after the hold.
 * Tapping outside, or the Android back button, closes it.
 */
export function SendWheel({ open, anchor, items, onSelect, onClose }: {
  open: boolean;
  anchor: SendWheelAnchor | null;
  items: readonly SendWheelItem[];
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const reduce = useReducedMotionPreference();
  const { width: windowWidth } = useWindowDimensions();
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  if (!open || !anchor) return null;
  const centerX = anchor.x + anchor.width / 2;
  const centerY = anchor.y + anchor.height / 2;
  const step = items.length > 1 ? (ARC_START - ARC_END) / (items.length - 1) : 0;
  return (
    <Overlay visible onRequestClose={onClose}>
      <Pressable
        style={StyleSheet.absoluteFill}
        accessibilityRole="button"
        accessibilityLabel={t('common.close')}
        onPress={onClose}
      />
      <View accessibilityRole="menu" accessibilityLabel={t('sendWheel.label')} style={StyleSheet.absoluteFill} pointerEvents="box-none">
        {items.map((item, index) => {
          const angle = ((ARC_START - step * index) * Math.PI) / 180;
          const cos = Math.cos(angle);
          const sin = Math.sin(angle);
          const size = sizes[item.id];
          // The item's edge facing the button sits on the arc, whatever its size.
          const left = size ? Math.min(Math.max(8, centerX + RADIUS * cos - size.width / 2 + (size.width / 2) * cos), windowWidth - size.width - 8) : 0;
          const top = size ? centerY - RADIUS * sin - size.height / 2 - (size.height / 2) * sin : 0;
          const disabled = Boolean(item.reason);
          return (
            <Animated.View
              key={item.id}
              entering={reduce ? undefined : FadeIn.duration(150)}
              style={[styles.item, { left, top, opacity: size ? 1 : 0 }]}
              onLayout={(event) => {
                const { width, height } = event.nativeEvent.layout;
                if (size?.width === width && size.height === height) return;
                setSizes((current) => ({ ...current, [item.id]: { width, height } }));
              }}
            >
              <Pressable
                accessibilityRole="menuitem"
                accessibilityLabel={item.label}
                accessibilityHint={item.reason}
                accessibilityState={{ disabled, selected: item.selected }}
                disabled={disabled}
                onPress={() => {
                  onClose();
                  onSelect(item.id);
                }}
                className={`max-w-64 flex-row items-center gap-2 rounded-full border bg-background px-3.5 py-2 shadow-sm active:opacity-70 ${item.selected ? 'border-primary' : 'border-border'} ${disabled ? 'opacity-50' : ''}`}
              >
                <Icon name={item.icon} size={16} className={item.selected ? 'text-primary' : 'text-muted'} />
                <View className="shrink">
                  <Text size="sm" className="font-medium">{item.label}</Text>
                  {item.reason ? <Text size="xs" className="text-muted">{item.reason}</Text> : null}
                </View>
              </Pressable>
            </Animated.View>
          );
        })}
      </View>
    </Overlay>
  );
}

const styles = StyleSheet.create({
  item: { position: 'absolute' },
});
