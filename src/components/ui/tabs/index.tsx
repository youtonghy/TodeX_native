import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { Pressable, ScrollView, Text, View, type PressableProps, type ScrollViewInstance, type TextProps } from 'react-native';
import { cx } from '../../../utils/cx';

type TabsVariant = 'filled' | 'pill' | 'underlined';

type TabsContextValue = {
  value: string;
  onValueChange: (value: string) => void;
  variant: TabsVariant;
  onTriggerLayout: (value: string, x: number, width: number) => void;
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
  const layouts = useRef(new Map<string, { x: number; width: number }>());
  const width = useRef(0);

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
  }, [scrollable, value, bringIntoView]);

  const context = useMemo<TabsContextValue>(
    () => ({
      value,
      onValueChange,
      variant,
      onTriggerLayout: (key, x, triggerWidth) => {
        layouts.current.set(key, { x, width: triggerWidth });
        if (scrollable && key === value) bringIntoView(key);
      },
    }),
    [value, onValueChange, variant, scrollable, bringIntoView]
  );

  const barClass = cx(
    'flex-row',
    isPillVariant(variant)
      ? 'rounded-2lg bg-segmented-control-background p-0.5'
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
          contentContainerClassName={isPillVariant(variant) ? 'gap-0.5' : undefined}
          accessibilityRole="tablist"
        >
          {children}
        </ScrollView>
      ) : (
        <View role="tablist" className={barClass}>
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
        context.onTriggerLayout(value, event.nativeEvent.layout.x, event.nativeEvent.layout.width);
        onLayout?.(event);
      }}
      className={cx(
        'flex-row items-center justify-center gap-1.5 px-3 py-1.5 web:outline-none',
        isPillVariant(context.variant)
          ? selected
            ? 'rounded-lg bg-segmented-control-selected-background shadow-2xs'
            : 'rounded-lg'
          : selected
            ? '-mb-px border-b-2 border-accent-600'
            : '-mb-px border-b-2 border-transparent',
        disabled && 'opacity-40',
        className
      )}
    >
      <TriggerContext.Provider value={trigger}>{children}</TriggerContext.Provider>
    </Pressable>
  );
}

function TabsTriggerText({ className, ...props }: TextProps & { className?: string }) {
  const { selected } = useContext(TriggerContext);
  return (
    <Text
      maxFontSizeMultiplier={2}
      {...props}
      className={cx(
        selected ? 'text-body-2-semibold text-text-primary' : 'text-body-2-medium text-text-secondary',
        className
      )}
    />
  );
}

const SegmentedControl = Tabs;

export { SegmentedControl, Tabs, TabsTrigger, TabsTriggerText };
