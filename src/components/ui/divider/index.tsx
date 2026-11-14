import React from 'react';
import { Platform, View } from 'react-native';
import { cx } from '../../../utils/cx';

type DividerOrientation = 'horizontal' | 'vertical';

type IDividerProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  orientation?: DividerOrientation;
};

const Divider = React.forwardRef<React.ComponentRef<typeof View>, IDividerProps>(
  function Divider({ className, orientation = 'horizontal', ...props }, ref) {
    return (
      <View
        ref={ref}
        {...props}
        aria-orientation={orientation}
        role={Platform.OS === 'web' ? 'separator' : undefined}
        className={cx(
          'bg-separator-border',
          orientation === 'vertical' ? 'h-full w-px' : 'h-px w-auto',
          className
        )}
      />
    );
  }
);

Divider.displayName = 'Divider';

export { Divider };
