'use client';
import React from 'react';
import { Switch as RNSwitch } from 'react-native';
import { createSwitch } from '@gluestack-ui/core/switch/creator';
import { withStyleContext } from '@gluestack-ui/utils/nativewind-utils';

const UISwitch = createSwitch({
  Root: withStyleContext(RNSwitch),
});

// TodeX: Uniwind types a Switch's `className` as `never` and colours it through
// its `*ClassName` props instead, so the generated `tva` classes (focus ring,
// `size` scale, invalid border) are dropped and the track takes the theme's
// primary colour when on.
type ISwitchProps = React.ComponentProps<typeof UISwitch>;
const Switch = React.forwardRef<
  React.ComponentRef<typeof UISwitch>,
  ISwitchProps
>(function Switch(props, ref) {
  return <UISwitch ref={ref} trackColorOnClassName="accent-primary" {...props} />;
});

Switch.displayName = 'Switch';
export { Switch };
