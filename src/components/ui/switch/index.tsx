import React from 'react';
import { Switch as RNSwitch } from 'react-native';
import { withUniwind } from 'uniwind';

const StyledSwitch = withUniwind(RNSwitch);

export type SwitchProps = React.ComponentPropsWithoutRef<typeof StyledSwitch> & {
  size?: 'sm' | 'md' | 'lg';
  isDisabled?: boolean;
  onToggle?: () => void;
};

const SIZE_TRANSFORM: Record<NonNullable<SwitchProps['size']>, { transform: { scale: number }[] } | undefined> = {
  sm: { transform: [{ scale: 0.8 }] },
  md: undefined,
  lg: { transform: [{ scale: 1.15 }] },
};

// Uses BoardUI's blue accent fill for the active track via Uniwind's
// `trackColorOnClassName` while preserving native iOS/Android Switch controls.
const Switch = React.forwardRef<React.ComponentRef<typeof RNSwitch>, SwitchProps>(
  function Switch({ size = 'md', isDisabled, disabled, onToggle, onValueChange, style, ...props }, ref) {
    const off = Boolean(disabled ?? isDisabled);
    const scaleStyle = SIZE_TRANSFORM[size];
    return (
      <StyledSwitch
        ref={ref}
        disabled={off}
        trackColorOnClassName="accent-accent-600"
        trackColorOffClassName="accent-background-tertiary-default"
        thumbColorClassName="accent-control-indicator-background"
        onValueChange={(next) => {
          onValueChange?.(next);
          onToggle?.();
        }}
        style={[scaleStyle, style]}
        {...props}
      />
    );
  }
);

Switch.displayName = 'Switch';

export { Switch };
