import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { cx } from '../../../utils/cx';
import { Icon } from '../../icon';

type CheckboxSize = 'sm' | 'md' | 'lg';

type CheckboxGroupContextValue = {
  values: string[];
  onToggle: (value: string, checked: boolean) => void;
  isDisabled: boolean;
  isInvalid: boolean;
};

const CheckboxGroupContext = createContext<CheckboxGroupContextValue | null>(null);

type CheckboxItemContextValue = {
  checked: boolean;
  isIndeterminate: boolean;
  isDisabled: boolean;
  isInvalid: boolean;
  size: CheckboxSize;
};

const CheckboxContext = createContext<CheckboxItemContextValue>({
  checked: false,
  isIndeterminate: false,
  isDisabled: false,
  isInvalid: false,
  size: 'md',
});

const INDICATOR_SIZE: Record<CheckboxSize, string> = {
  sm: 'size-3.5 rounded-[4px]',
  md: 'size-4 rounded-[5px]',
  lg: 'size-5 rounded-[6px]',
};

const ICON_SIZE_PX: Record<CheckboxSize, number> = {
  sm: 10,
  md: 12,
  lg: 14,
};

export type CheckboxGroupProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  value?: string[];
  defaultValue?: string[];
  onChange?: (values: string[]) => void;
  isDisabled?: boolean;
  isInvalid?: boolean;
};

const CheckboxGroup = React.forwardRef<React.ComponentRef<typeof View>, CheckboxGroupProps>(
  function CheckboxGroup(
    { className, value, defaultValue = [], onChange, isDisabled = false, isInvalid = false, ...props },
    ref
  ) {
    const [internalValues, setInternalValues] = useState<string[]>(defaultValue);
    const activeValues = value ?? internalValues;

    const onToggle = useCallback(
      (itemValue: string, checked: boolean) => {
        const next = checked
          ? activeValues.includes(itemValue)
            ? activeValues
            : [...activeValues, itemValue]
          : activeValues.filter((entry) => entry !== itemValue);
        if (value === undefined) setInternalValues(next);
        onChange?.(next);
      },
      [activeValues, onChange, value]
    );

    const ctxValue = useMemo<CheckboxGroupContextValue>(
      () => ({ values: activeValues, onToggle, isDisabled, isInvalid }),
      [activeValues, onToggle, isDisabled, isInvalid]
    );

    return (
      <CheckboxGroupContext.Provider value={ctxValue}>
        <View ref={ref} className={cx('gap-2', className)} {...props} />
      </CheckboxGroupContext.Provider>
    );
  }
);

export type CheckboxProps = Omit<React.ComponentPropsWithoutRef<typeof Pressable>, 'onPress' | 'children'> & {
  className?: string;
  value: string;
  size?: CheckboxSize;
  isChecked?: boolean;
  isIndeterminate?: boolean;
  defaultIsChecked?: boolean;
  onChange?: (isSelected: boolean) => void;
  isDisabled?: boolean;
  isInvalid?: boolean;
  children?: React.ReactNode;
};

const Checkbox = React.forwardRef<React.ComponentRef<typeof Pressable>, CheckboxProps>(
  function Checkbox(
    {
      className,
      value,
      size = 'md',
      isChecked,
      isIndeterminate = false,
      defaultIsChecked = false,
      onChange,
      isDisabled,
      disabled,
      isInvalid,
      children,
      ...props
    },
    ref
  ) {
    const group = useContext(CheckboxGroupContext);
    const [internalChecked, setInternalChecked] = useState(defaultIsChecked);

    const checked =
      group !== null
        ? group.values.includes(value)
        : isChecked !== undefined
          ? isChecked
          : internalChecked;

    const off = Boolean(disabled ?? isDisabled ?? group?.isDisabled);
    const invalid = Boolean(isInvalid ?? group?.isInvalid);

    const handlePress = useCallback(() => {
      if (off) return;
      const next = !checked;
      if (group) {
        group.onToggle(value, next);
      } else if (isChecked === undefined) {
        setInternalChecked(next);
      }
      onChange?.(next);
    }, [off, checked, group, value, isChecked, onChange]);

    const itemContext = useMemo<CheckboxItemContextValue>(
      () => ({ checked, isIndeterminate, isDisabled: off, isInvalid: invalid, size }),
      [checked, isIndeterminate, off, invalid, size]
    );

    return (
      <CheckboxContext.Provider value={itemContext}>
        <Pressable
          ref={ref}
          onPress={handlePress}
          disabled={off}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isIndeterminate ? 'mixed' : checked, disabled: off }}
          className={cx(
            'flex-row items-center justify-start gap-2 web:select-none',
            off && 'opacity-50',
            className
          )}
          {...props}
        >
          {children}
        </Pressable>
      </CheckboxContext.Provider>
    );
  }
);

export type CheckboxIndicatorProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
};

const CheckboxIndicator = React.forwardRef<React.ComponentRef<typeof View>, CheckboxIndicatorProps>(
  function CheckboxIndicator({ className, ...props }, ref) {
    const { checked, isIndeterminate, isInvalid, size } = useContext(CheckboxContext);
    const filled = checked || isIndeterminate;
    return (
      <View
        ref={ref}
        className={cx(
          'shrink-0 items-center justify-center border shadow-2xs',
          INDICATOR_SIZE[size],
          filled
            ? 'border-accent-600 bg-linear-to-b from-accent-500 to-accent-600'
            : isInvalid
              ? 'border-border-error-default bg-background-primary-default'
              : 'border-border-checkbox-default bg-background-primary-default',
          className
        )}
        {...props}
      />
    );
  }
);

export type CheckboxLabelProps = React.ComponentPropsWithoutRef<typeof Text> & {
  className?: string;
};

const CheckboxLabel = React.forwardRef<React.ComponentRef<typeof Text>, CheckboxLabelProps>(
  function CheckboxLabel({ className, ...props }, ref) {
    const { isDisabled } = useContext(CheckboxContext);
    return (
      <Text
        ref={ref}
        maxFontSizeMultiplier={2}
        className={cx(
          'text-body-2-medium text-text-primary web:select-none',
          isDisabled && 'opacity-60',
          className
        )}
        {...props}
      />
    );
  }
);

export type CheckboxIconProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  size?: number;
};

const CheckboxIcon = React.forwardRef<React.ComponentRef<typeof View>, CheckboxIconProps>(
  function CheckboxIcon({ className, size: iconPx, ...props }, ref) {
    const { checked, isIndeterminate, size } = useContext(CheckboxContext);
    if (!checked && !isIndeterminate) return null;
    return (
      <View ref={ref} className="items-center justify-center" {...props}>
        <Icon
          name={isIndeterminate && !checked ? 'remove' : 'checkmark'}
          size={iconPx ?? ICON_SIZE_PX[size]}
          className={cx('text-white', className)}
        />
      </View>
    );
  }
);

Checkbox.displayName = 'Checkbox';
CheckboxGroup.displayName = 'CheckboxGroup';
CheckboxIndicator.displayName = 'CheckboxIndicator';
CheckboxLabel.displayName = 'CheckboxLabel';
CheckboxIcon.displayName = 'CheckboxIcon';

export { Checkbox, CheckboxGroup, CheckboxIcon, CheckboxIndicator, CheckboxLabel };
