'use client';
import { tva } from '@gluestack-ui/utils/nativewind-utils';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { Pressable, ScrollView, Text, View, type PressableProps, type ScrollViewInstance, type TextProps } from 'react-native';

// TodeX: a tab bar in the generated Tabs' styles. The generated component (alpha)
// called hooks conditionally and wrote into its context; the app only needs the
// bar (no panels), so this keeps its look with a small controlled API.

type Variant = 'filled' | 'underlined';

type TabsContextValue = {
  value: string;
  onValueChange: (value: string) => void;
  variant: Variant;
  /** Remembers a trigger's offset so a scrolling bar can bring the selection into view. */
  onTriggerLayout: (value: string, x: number, width: number) => void;
};

const TabsContext = createContext<TabsContextValue | null>(null);
const TriggerContext = createContext<{ selected: boolean }>({ selected: false });

const tabsListStyle = tva({
  base: 'flex-row',
  variants: {
    variant: {
      filled: 'bg-muted p-1 rounded-lg',
      underlined: 'border-b border-border',
    },
  },
});

const tabsTriggerStyle = tva({
  base: 'justify-center items-center flex-row gap-1 px-3 py-1.5 web:outline-none data-[disabled=true]:opacity-40',
  variants: {
    variant: {
      filled: 'rounded-md',
      underlined: '-mb-px border-b-2 border-transparent',
    },
    selected: {
      true: '',
    },
  },
  compoundVariants: [
    { variant: 'filled', selected: true, class: 'bg-background shadow-xs' },
    { variant: 'underlined', selected: true, class: 'border-primary' },
  ],
});

const tabsTriggerTextStyle = tva({
  base: 'text-foreground/70 font-medium text-sm',
  variants: {
    selected: {
      true: 'text-foreground',
    },
  },
});

type ITabsProps = {
  value: string;
  onValueChange: (value: string) => void;
  variant?: Variant;
  /** Scroll horizontally when the triggers outgrow the bar (the selected one is kept in view). */
  scrollable?: boolean;
  className?: string;
  children?: React.ReactNode;
};

function Tabs({ value, onValueChange, variant = 'filled', scrollable = false, className, children }: ITabsProps) {
  const scroll = useRef<ScrollViewInstance>(null);
  const layouts = useRef(new Map<string, { x: number; width: number }>());
  const width = useRef(0);

  const bringIntoView = useCallback((key: string) => {
    const layout = layouts.current.get(key);
    if (!layout || !scroll.current) return;
    scroll.current.scrollTo({ x: Math.max(0, layout.x + layout.width / 2 - width.current / 2), animated: true });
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
    [value, onValueChange, variant, scrollable, bringIntoView],
  );

  return (
    <TabsContext.Provider value={context}>
      {scrollable ? (
        <ScrollView
          ref={scroll}
          horizontal
          showsHorizontalScrollIndicator={false}
          onLayout={(event) => { width.current = event.nativeEvent.layout.width; }}
          className={tabsListStyle({ variant, class: className })}
          contentContainerClassName={variant === 'filled' ? 'gap-1' : undefined}
          accessibilityRole="tablist"
        >
          {children}
        </ScrollView>
      ) : (
        <View role="tablist" className={tabsListStyle({ variant, class: className })}>{children}</View>
      )}
    </TabsContext.Provider>
  );
}

type ITabsTriggerProps = Omit<PressableProps, 'children'> & {
  value: string;
  className?: string;
  children?: React.ReactNode;
};

function TabsTrigger({ value, className, children, onLayout, disabled, ...props }: ITabsTriggerProps) {
  const context = useContext(TabsContext);
  const selected = context?.value === value;
  const trigger = useMemo(() => ({ selected }), [selected]);
  if (!context) throw new Error('TabsTrigger must be rendered inside Tabs');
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
      className={tabsTriggerStyle({ variant: context.variant, selected, class: className })}
    >
      <TriggerContext.Provider value={trigger}>{children}</TriggerContext.Provider>
    </Pressable>
  );
}

function TabsTriggerText({ className, ...props }: TextProps & { className?: string }) {
  const { selected } = useContext(TriggerContext);
  return <Text {...props} className={tabsTriggerTextStyle({ selected, class: className })} />;
}

export { Tabs, TabsTrigger, TabsTriggerText };
