import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View, type LayoutRectangle, type PressableProps, type ScrollViewInstance, type TextProps } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { withUniwind } from 'uniwind';
import { cx } from '../../../utils/cx';

const StyledAnimatedView = withUniwind(Animated.View);

/** BoardUI's segmented thumb: 200 ms ease; Reanimated skips it under the system's reduced motion. */
const THUMB_TIMING = { duration: 200, easing: Easing.ease };

type TabsVariant = 'filled' | 'pill' | 'underlined';

type TabsContextValue = {
  value: string;
  onValueChange: (value: string) => void;
  variant: TabsVariant;
  onTriggerLayout: (value: string, layout: LayoutRectangle) => void;
};

const TabsContext = createContext<TabsContextValue | null>(null);
const TriggerContext = createContext<{ selected: boolean; variant: TabsVariant }>({
  selected: false,
  variant: 'filled',
});

function isPillVariant(variant: TabsVariant): boolean {
  return variant === 'filled' || variant === 'pill';
}

export type TabsProps = {
  value: string;
  onValueChange: (value: string) => void;
  variant?: TabsVariant;
  scrollable?: boolean;
  className?: string;
  children?: React.ReactNode;
};

function Tabs({
  value,
  onValueChange,
  variant = 'filled',
  scrollable = false,
  className,
  children,
}: TabsProps) {
  const scroll = useRef<ScrollViewInstance>(null);
  const layouts = useRef(new Map<string, LayoutRectangle>());
  const width = useRef(0);
  const pill = isPillVariant(variant);
  // BoardUI SegmentedControl: one thumb slides behind the selected trigger
  // instead of each trigger painting its own background.
  const thumbX = useSharedValue(0);
  const thumbY = useSharedValue(0);
  const thumbWidth = useSharedValue(0);
  const thumbHeight = useSharedValue(0);
  const [thumbShown, setThumbShown] = useState(false);
  const thumbPlaced = useRef(false);
  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: thumbX.value }, { translateY: thumbY.value }],
    width: thumbWidth.value,
    height: thumbHeight.value,
  }));

  const placeThumb = useCallback((key: string) => {
    const layout = layouts.current.get(key);
    if (!pill || !layout) return;
    if (thumbPlaced.current) {
      thumbX.set(withTiming(layout.x, THUMB_TIMING));
      thumbY.set(withTiming(layout.y, THUMB_TIMING));
      thumbWidth.set(withTiming(layout.width, THUMB_TIMING));
      thumbHeight.set(withTiming(layout.height, THUMB_TIMING));
    } else {
      thumbX.set(layout.x);
      thumbY.set(layout.y);
      thumbWidth.set(layout.width);
      thumbHeight.set(layout.height);
      thumbPlaced.current = true;
      setThumbShown(true);
    }
  }, [pill, thumbX, thumbY, thumbWidth, thumbHeight]);

  const bringIntoView = useCallback((key: string) => {
    const layout = layouts.current.get(key);
    if (!layout || !scroll.current) return;
    scroll.current.scrollTo({
      x: Math.max(0, layout.x + layout.width / 2 - width.current / 2),
      animated: true,
    });
  }, []);

  useEffect(() => {
    if (scrollable) bringIntoView(value);
    placeThumb(value);
  }, [scrollable, value, bringIntoView, placeThumb]);

  const context = useMemo<TabsContextValue>(
    () => ({
      value,
      onValueChange,
      variant,
      onTriggerLayout: (key, layout) => {
        layouts.current.set(key, layout);
        if (key !== value) return;
        if (scrollable) bringIntoView(key);
        placeThumb(key);
      },
    }),
    [value, onValueChange, variant, scrollable, bringIntoView, placeThumb]
  );

  const thumb = pill ? (
    <StyledAnimatedView
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      className={cx('absolute left-0 top-0 rounded-md bg-segmented-control-selected-background shadow-2xs', !thumbShown && 'opacity-0')}
      style={thumbStyle}
    />
  ) : null;

  const barClass = cx(
    'flex-row',
    pill
      ? 'rounded-2lg bg-segmented-control-background p-1'
      : 'border-b border-separator-border',
    className
  );

  return (
    <TabsContext.Provider value={context}>
      {scrollable ? (
        <ScrollView
          ref={scroll}
          horizontal
          showsHorizontalScrollIndicator={false}
          onLayout={(event) => {
            width.current = event.nativeEvent.layout.width;
          }}
          className={barClass}
          contentContainerClassName={pill ? 'gap-0.5' : undefined}
          accessibilityRole="tablist"
        >
          {thumb}
          {children}
        </ScrollView>
      ) : (
        <View role="tablist" className={cx(pill && 'gap-0.5', barClass)}>
          {thumb}
          {children}
        </View>
      )}
    </TabsContext.Provider>
  );
}

export type TabsTriggerProps = Omit<PressableProps, 'children'> & {
  value: string;
  className?: string;
  children?: React.ReactNode;
};

function TabsTrigger({ value, className, children, onLayout, disabled, ...props }: TabsTriggerProps) {
  const context = useContext(TabsContext);
  if (!context) throw new Error('TabsTrigger must be rendered inside Tabs');
  const selected = context.value === value;
  const trigger = useMemo(
    () => ({ selected, variant: context.variant }),
    [selected, context.variant]
  );

  return (
    <Pressable
      {...props}
      disabled={disabled}
      role="tab"
      accessibilityState={{ selected, disabled: Boolean(disabled) }}
      onPress={() => context.onValueChange(value)}
      onLayout={(event) => {
        context.onTriggerLayout(value, event.nativeEvent.layout);
        onLayout?.(event);
      }}
      className={cx(
        'flex-row items-center justify-center gap-1.5 web:outline-none',
        isPillVariant(context.variant)
          ? 'rounded-md px-2.5 py-1'
          : selected
            ? '-mb-px border-b-2 border-accent-600'
            : '-mb-px border-b-2 border-transparent',
        !isPillVariant(context.variant) && 'px-3 py-1.5',
        disabled && 'opacity-40',
        className
      )}
    >
      <TriggerContext.Provider value={trigger}>{children}</TriggerContext.Provider>
    </Pressable>
  );
}

/**
 * A trigger's label. `small` is the desktop's compact SegmentedControl
 * (Caption 1, semibold when selected), for toggles inside dense panes.
 */
function TabsTriggerText({ className, size = 'medium', ...props }: TextProps & { className?: string; size?: 'medium' | 'small' }) {
  const { selected, variant } = useContext(TriggerContext);
  // BoardUI SegmentedControlItem: Body Medium / Regular; the underline tabs keep Body 2.
  const pill = isPillVariant(variant);
  return (
    <Text
      maxFontSizeMultiplier={2}
      {...props}
      className={cx(
        size === 'small'
          ? selected ? 'text-caption-1-semibold text-text-primary' : 'text-caption-1-regular text-text-secondary'
          : pill
            ? selected ? 'text-body-medium text-text-primary' : 'text-body-regular text-text-secondary'
          : selected ? 'text-body-2-semibold text-text-primary' : 'text-body-2-medium text-text-secondary',
        className
      )}
    />
  );
}

const SegmentedControl = Tabs;

export { SegmentedControl, Tabs, TabsTrigger, TabsTriggerText };
