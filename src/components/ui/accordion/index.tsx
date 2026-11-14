import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { cx } from '../../../utils/cx';
import { Icon } from '../../icon';
import { AnimatedHeight } from './AccordionAnimatedHeight';
import { AnimatedIcon } from './AccordionAnimatedIcon';
import { accordionAnimationConfig } from './animation-config';

type AccordionType = 'single' | 'multiple';

type AccordionContextValue = {
  type: AccordionType;
  expandedValues: string[];
  toggleValue: (itemValue: string) => void;
  isDisabled: boolean;
  variant: 'filled' | 'unfilled';
  size: 'sm' | 'md' | 'lg';
};

const AccordionContext = createContext<AccordionContextValue>({
  type: 'single',
  expandedValues: [],
  toggleValue: () => undefined,
  isDisabled: false,
  variant: 'filled',
  size: 'md',
});

type AccordionItemContextValue = {
  value: string;
  isExpanded: boolean;
  isDisabled: boolean;
};

const AccordionItemContext = createContext<AccordionItemContextValue>({
  value: '',
  isExpanded: false,
  isDisabled: false,
});

function toArray(val: string | string[] | undefined): string[] {
  if (val === undefined) return [];
  return Array.isArray(val) ? val : [val];
}

export type AccordionProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  type?: AccordionType;
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (values: string[]) => void;
  isCollapsible?: boolean;
  isDisabled?: boolean;
  variant?: 'filled' | 'unfilled';
  size?: 'sm' | 'md' | 'lg';
};

const Accordion = React.forwardRef<React.ComponentRef<typeof View>, AccordionProps>(
  function Accordion(
    {
      className,
      type = 'single',
      value,
      defaultValue,
      onValueChange,
      isCollapsible = true,
      isDisabled = false,
      variant = 'filled',
      size = 'md',
      ...props
    },
    ref
  ) {
    const [internalValues, setInternalValues] = useState<string[]>(() => toArray(defaultValue));
    const expandedValues = value ?? internalValues;

    const toggleValue = useCallback(
      (itemValue: string) => {
        if (isDisabled) return;
        const currentlyExpanded = expandedValues.includes(itemValue);
        let next: string[];
        if (type === 'multiple') {
          next = currentlyExpanded
            ? expandedValues.filter((entry) => entry !== itemValue)
            : [...expandedValues, itemValue];
        } else if (currentlyExpanded) {
          next = isCollapsible ? [] : expandedValues;
        } else {
          next = [itemValue];
        }
        if (value === undefined) setInternalValues(next);
        onValueChange?.(next);
      },
      [expandedValues, isCollapsible, isDisabled, onValueChange, type, value]
    );

    const ctxValue = useMemo<AccordionContextValue>(
      () => ({ type, expandedValues, toggleValue, isDisabled, variant, size }),
      [type, expandedValues, toggleValue, isDisabled, variant, size]
    );

    return (
      <AccordionContext.Provider value={ctxValue}>
        <View ref={ref} className={cx('w-full', className)} {...props} />
      </AccordionContext.Provider>
    );
  }
);

export type AccordionItemProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  value: string;
  isDisabled?: boolean;
};

const AccordionItem = React.forwardRef<React.ComponentRef<typeof View>, AccordionItemProps>(
  function AccordionItem({ className, value, isDisabled, ...props }, ref) {
    const parent = useContext(AccordionContext);
    const isExpanded = parent.expandedValues.includes(value);
    const off = Boolean(isDisabled ?? parent.isDisabled);
    const ctxValue = useMemo<AccordionItemContextValue>(
      () => ({ value, isExpanded, isDisabled: off }),
      [value, isExpanded, off]
    );

    return (
      <AccordionItemContext.Provider value={ctxValue}>
        <View ref={ref} className={cx(className)} {...props} />
      </AccordionItemContext.Provider>
    );
  }
);

const AccordionHeader = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string }
>(function AccordionHeader({ className, ...props }, ref) {
  return (
    <View
      ref={ref}
      role={Platform.OS === 'web' ? 'heading' : undefined}
      accessibilityRole={Platform.OS === 'web' ? 'header' : undefined}
      className={cx('m-0 py-2.5', className)}
      {...props}
    />
  );
});

const AccordionTrigger = React.forwardRef<
  React.ComponentRef<typeof Pressable>,
  React.ComponentPropsWithoutRef<typeof Pressable> & { className?: string }
>(function AccordionTrigger({ className, disabled, onPress, ...props }, ref) {
  const accordion = useContext(AccordionContext);
  const item = useContext(AccordionItemContext);
  const off = Boolean(disabled ?? item.isDisabled);

  return (
    <Pressable
      ref={ref}
      disabled={off}
      accessibilityRole="button"
      accessibilityState={{ expanded: item.isExpanded, disabled: off }}
      onPress={(event) => {
        accordion.toggleValue(item.value);
        onPress?.(event);
      }}
      className={cx(
        'w-full flex-row items-center justify-between gap-3 web:outline-none',
        off && 'opacity-40',
        className
      )}
      {...props}
    />
  );
});

const AccordionTitleText = React.forwardRef<
  React.ComponentRef<typeof Text>,
  React.ComponentPropsWithoutRef<typeof Text> & { className?: string }
>(function AccordionTitleText({ className, ...props }, ref) {
  return (
    <Text
      ref={ref}
      maxFontSizeMultiplier={2}
      className={cx('flex-1 text-left text-body-medium text-text-primary', className)}
      {...props}
    />
  );
});

const AccordionContent = React.forwardRef<
  React.ComponentRef<typeof View>,
  React.ComponentPropsWithoutRef<typeof View> & { className?: string }
>(function AccordionContent({ className, children, ...props }, ref) {
  const { isExpanded } = useContext(AccordionItemContext);
  return (
    <AnimatedHeight
      isExpanded={isExpanded}
      duration={accordionAnimationConfig.contentDuration}
    >
      <View ref={ref} className={cx('pb-4', className)} {...props}>
        {isExpanded ? children : null}
      </View>
    </AnimatedHeight>
  );
});

const AccordionContentText = React.forwardRef<
  React.ComponentRef<typeof Text>,
  React.ComponentPropsWithoutRef<typeof Text> & { className?: string }
>(function AccordionContentText({ className, ...props }, ref) {
  return (
    <Text
      ref={ref}
      maxFontSizeMultiplier={2}
      className={cx('text-body-regular text-text-primary', className)}
      {...props}
    />
  );
});

const AccordionIcon = React.forwardRef<
  React.ComponentRef<typeof View>,
  {
    as?: React.ComponentType<{ size?: number; className?: string }>;
    className?: string;
    size?: number;
    children?: React.ReactNode;
  }
>(function AccordionIcon({ as: IconComponent, className, size = 16, children }, ref) {
  const { isExpanded } = useContext(AccordionItemContext);
  return (
    <AnimatedIcon
      isExpanded={isExpanded}
      duration={accordionAnimationConfig.iconDuration}
      rotation={accordionAnimationConfig.iconRotation}
    >
      <View ref={ref} className="items-center justify-center">
        {IconComponent ? (
          <IconComponent size={size} className={cx('text-foreground-icon-secondary', className)} />
        ) : (
          children
        )}
      </View>
    </AnimatedIcon>
  );
});

function AccordionChevron({ className }: { className?: string }) {
  const { isExpanded } = useContext(AccordionItemContext);
  return (
    <AnimatedIcon
      isExpanded={isExpanded}
      duration={accordionAnimationConfig.iconDuration}
      rotation={accordionAnimationConfig.iconRotation}
    >
      <Icon
        name="chevron-down"
        size={16}
        className={cx('text-foreground-icon-secondary', className)}
      />
    </AnimatedIcon>
  );
}

Accordion.displayName = 'Accordion';
AccordionItem.displayName = 'AccordionItem';
AccordionHeader.displayName = 'AccordionHeader';
AccordionTrigger.displayName = 'AccordionTrigger';
AccordionTitleText.displayName = 'AccordionTitleText';
AccordionContentText.displayName = 'AccordionContentText';
AccordionIcon.displayName = 'AccordionIcon';
AccordionContent.displayName = 'AccordionContent';
AccordionChevron.displayName = 'AccordionChevron';

export {
  Accordion,
  AccordionChevron,
  AccordionContent,
  AccordionContentText,
  AccordionHeader,
  AccordionIcon,
  AccordionItem,
  AccordionTitleText,
  AccordionTrigger,
};
