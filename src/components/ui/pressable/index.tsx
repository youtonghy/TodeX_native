import React from 'react';
import { Pressable as RNPressable } from 'react-native';
import { cx } from '../../../utils/cx';

type IPressableProps = React.ComponentPropsWithoutRef<typeof RNPressable> & {
  className?: string;
  isDisabled?: boolean;
};

const Pressable = React.forwardRef<React.ComponentRef<typeof RNPressable>, IPressableProps>(
  function Pressable({ className, isDisabled, disabled, ...props }, ref) {
    const off = Boolean(disabled ?? isDisabled);
    return (
      <RNPressable
        ref={ref}
        disabled={off}
        accessibilityRole="button"
        accessibilityState={{ disabled: off }}
        className={cx(
          'web:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          off && 'opacity-40',
          className
        )}
        {...props}
      />
    );
  }
);

Pressable.displayName = 'Pressable';

export { Pressable };
