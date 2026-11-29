import { normalizeReasoningEffort } from '@todex/protocol/todex';
import { useEffect, useState } from 'react';
import { Pressable, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { effortLabel } from '../../session/models';
import { useReducedMotionPreference } from '@todex/beui/beui/hooks/use-reduced-motion';
import { Icon } from '../icon';
import { Text } from '../text';

/** Effort → its colour on the model control and the slider fill (the desktop's `--effort-color`). */
const EFFORT_COLORS: Record<string, { text: string; bg: string }> = {
  none: { text: 'text-effort-none', bg: 'bg-effort-none' },
  minimal: { text: 'text-effort-minimal', bg: 'bg-effort-minimal' },
  low: { text: 'text-effort-low', bg: 'bg-effort-low' },
  medium: { text: 'text-primary', bg: 'bg-primary' },
  high: { text: 'text-effort-high', bg: 'bg-effort-high' },
  xhigh: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
  max: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
  ultra: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
  ultracode: { text: 'text-effort-xhigh', bg: 'bg-effort-xhigh' },
};

export function effortColors(effort: string | null | undefined): { text: string; bg: string } {
  return EFFORT_COLORS[normalizeReasoningEffort(effort) ?? ''] ?? EFFORT_COLORS.medium;
}

// The desktop's `ModelReasoningCard` slider (BoardUI's EffortSlider): a
// 27-point track, a 21-point thumb travelling edge to edge, so the stops run
// from half a thumb in on the left to half a thumb in on the right.
const TRACK = 27;
const THUMB = 21;
const INSET = THUMB / 2;
const MOVE = { duration: 150, easing: Easing.out(Easing.quad) };

/** Where stop `index` of `count` sits on a track `width` wide. */
function stopX(width: number, index: number, count: number): number {
  return count <= 1 ? width / 2 : INSET + (width - THUMB) * (index / (count - 1));
}

/**
 * The desktop's model card: the model and its effort as a title (tapping it
 * lists every model), then the stepped effort slider, tapped or dragged.
 */
export function EffortCard({ modelName, efforts, value, onChange, onModelPress, label, modelLabel, unsupported }: {
  modelName: string;
  /** The model's efforts, lowest first. */
  efforts: readonly string[];
  value: string | null;
  onChange: (effort: string) => void;
  onModelPress: () => void;
  /** The slider's accessibility label. */
  label: string;
  /** The title's accessibility label. */
  modelLabel: string;
  /** Shown instead of the slider for a model without efforts. */
  unsupported: string;
}) {
  const reduce = useReducedMotionPreference();
  const count = efforts.length;
  const index = Math.max(0, efforts.indexOf(value ?? ''));
  // Tinted by the step under the thumb when no effort is set, as on the desktop.
  const shown = value ?? efforts[index] ?? null;
  const colors = effortColors(shown);
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState(false);

  const thumb = useSharedValue(0);
  const fill = useSharedValue(0);
  useEffect(() => {
    if (!width) return;
    const x = stopX(width, index, count);
    // The fill reaches the thumb's trailing edge, so it lands flush against it.
    const reach = count <= 1 ? width : x + INSET;
    if (dragging || reduce) {
      thumb.value = x - INSET;
      fill.value = reach;
    } else {
      thumb.value = withTiming(x - INSET, MOVE);
      fill.value = withTiming(reach, MOVE);
    }
  }, [width, index, count, dragging, reduce, thumb, fill]);
  const thumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: thumb.value }] }));
  const fillStyle = useAnimatedStyle(() => ({ width: fill.value }));

  const pick = (x: number) => {
    if (count <= 1 || width <= THUMB) return;
    const travel = width - THUMB;
    const next = Math.round((Math.max(0, Math.min(travel, x - INSET)) / travel) * (count - 1));
    const effort = efforts[next];
    if (effort && effort !== value) onChange(effort);
  };
  // Horizontal drags only, so the sheet's list still scrolls vertically.
  const pan = Gesture.Pan()
    .runOnJS(true)
    .activeOffsetX([-4, 4])
    .failOffsetY([-10, 10])
    .onStart((event) => {
      setDragging(true);
      pick(event.x);
    })
    .onUpdate((event) => pick(event.x))
    .onFinalize(() => setDragging(false));
  const tap = Gesture.Tap().runOnJS(true).onEnd((event) => pick(event.x));

  return (
    <View className="gap-3 rounded-3xl border border-border bg-background px-3 pb-3 pt-2.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={modelLabel}
        onPress={onModelPress}
        className="min-h-8 flex-row items-center justify-center gap-0.5 self-center rounded-xl py-1 pl-2 pr-1 active:bg-surface"
      >
        <View className="shrink flex-row items-baseline gap-1.5 px-0.5">
          <Text numberOfLines={1} className="shrink font-semibold">{modelName}</Text>
          {shown ? <Text className={`font-semibold ${colors.text}`}>{effortLabel(shown)}</Text> : null}
        </View>
        <Icon name="chevron-down" size={18} className="text-muted" />
      </Pressable>
      {count > 0 ? (
        <GestureDetector gesture={Gesture.Exclusive(pan, tap)}>
          <View
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={label}
            accessibilityValue={{ text: shown ? effortLabel(shown) : undefined }}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(event) => {
              const step = event.nativeEvent.actionName === 'increment' ? 1 : -1;
              const effort = efforts[Math.max(0, Math.min(count - 1, index + step))];
              if (effort && effort !== value) onChange(effort);
            }}
            onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
            style={{ height: TRACK }}
            className="w-full rounded-lg bg-surface"
          >
            <Animated.View style={[{ position: 'absolute', top: 0, bottom: 0, left: 0 }, fillStyle]} className={`rounded-lg ${colors.bg}`} />
            {width ? efforts.map((effort, i) => (
              // Ticks under the fill turn white; past the thumb they fade.
              <View
                key={effort}
                pointerEvents="none"
                style={{ position: 'absolute', top: 7, height: 13, width: 3, left: stopX(width, i, count) - 1.5, opacity: i > index ? 0.3 : 1 }}
                className={`rounded-[2px] ${i < index ? 'bg-white/60' : 'bg-muted'}`}
              />
            )) : null}
            <Animated.View
              pointerEvents="none"
              style={[{ position: 'absolute', top: 0, left: 0, width: THUMB, height: TRACK }, thumbStyle]}
              className="rounded-[7px] border border-border-strong bg-background shadow-sm"
            />
          </View>
        </GestureDetector>
      ) : (
        <Text size="sm" className="py-1.5 text-center text-muted">{unsupported}</Text>
      )}
    </View>
  );
}
