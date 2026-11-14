import React from 'react';
import { ActivityIndicator } from 'react-native';
import { withUniwind } from 'uniwind';
import { cx } from '../../../utils/cx';

const StyledActivityIndicator = withUniwind(ActivityIndicator);

const Spinner = React.forwardRef<
  React.ComponentRef<typeof ActivityIndicator>,
  React.ComponentProps<typeof ActivityIndicator>
>(function Spinner(
  {
    className,
    color,
    focusable = false,
    'aria-label': ariaLabel = 'loading',
    ...props
  },
  ref
) {
  return (
    <StyledActivityIndicator
      ref={ref}
      focusable={focusable}
      aria-label={ariaLabel}
      {...props}
      color={color}
      colorClassName={color ? undefined : 'accent-text-secondary'}
      className={cx(className)}
    />
  );
});

Spinner.displayName = 'Spinner';

export { Spinner };
