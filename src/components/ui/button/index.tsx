import React, { createContext, useContext, useMemo } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { withUniwind } from 'uniwind';
import { cx } from '../../../utils/cx';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'ghost'
  | 'danger'
  | 'link'
  | 'default'
  | 'solid'
  | 'outline'
  | 'destructive';

export type ButtonSize = 'medium' | 'small' | 'xs' | 'default' | 'sm' | 'md' | 'lg' | 'icon';
export type ButtonAction = 'primary' | 'secondary' | 'positive' | 'negative' | 'default';

type NormalizedVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'link';
type NormalizedSize = 'medium' | 'small' | 'xs' | 'lg' | 'icon';

type ButtonContextValue = {
  variant: NormalizedVariant;
  size: NormalizedSize;
  isDisabled: boolean;
};

const ButtonContext = createContext<ButtonContextValue>({
  variant: 'primary',
  size: 'medium',
  isDisabled: false,
});

function normalizeVariant(variant?: ButtonVariant, action?: ButtonAction): NormalizedVariant {
  if (action === 'negative') return 'danger';
  if (action === 'secondary') return 'secondary';
  switch (variant) {
    case 'secondary':
    case 'outline':
      return 'secondary';
    case 'ghost':
      return 'ghost';
    case 'danger':
    case 'destructive':
      return 'danger';
    case 'link':
      return 'link';
    case 'primary':
    case 'default':
    case 'solid':
    default:
      return 'primary';
  }
}

function normalizeSize(size?: ButtonSize): NormalizedSize {
  switch (size) {
    case 'small':
    case 'sm':
      return 'small';
    case 'xs':
      return 'xs';
    case 'lg':
      return 'lg';
    case 'icon':
      return 'icon';
    case 'medium':
    case 'md':
    case 'default':
    default:
      return 'medium';
  }
}

const CONTAINER_VARIANT: Record<NormalizedVariant, string> = {
  primary:
    'border border-accent-600 bg-linear-to-b from-accent-500 to-accent-600 active:from-accent-600 active:to-accent-700 shadow-xs',
  secondary:
    'border border-border-button-default bg-background-primary-default active:bg-background-primary-hover shadow-2xs',
  ghost:
    'bg-transparent active:bg-background-secondary-default',
  danger:
    'border border-red-600 bg-linear-to-b from-red-500 to-red-600 active:from-red-600 active:to-red-700 shadow-xs',
  link: 'bg-transparent px-0',
};

const CONTAINER_DISABLED: Record<NormalizedVariant, string> = {
  primary: 'border border-border-button-default bg-background-tertiary-default opacity-60 shadow-none',
  secondary: 'border border-border-button-default bg-background-primary-disabled opacity-50 shadow-none',
  ghost: 'opacity-40',
  danger: 'border border-red-300 dark:border-red-900 opacity-50 shadow-none',
  link: 'opacity-40',
};

const CONTAINER_SIZE: Record<NormalizedSize, string> = {
  xs: 'min-h-7 rounded-md px-2.5 py-1 gap-1',
  small: 'min-h-8 rounded-lg px-3 py-1.5 gap-1.5',
  medium: 'min-h-10 rounded-2lg px-4 py-2 gap-2',
  lg: 'min-h-11 rounded-2lg px-6 py-2.5 gap-2',
  icon: 'min-h-9 min-w-9 rounded-lg p-2',
};

const ICON_ONLY_SIZE: Record<NormalizedSize, string> = {
  xs: 'size-7 px-0 py-0 rounded-md',
  small: 'size-8 px-0 py-0 rounded-lg',
  medium: 'size-10 px-0 py-0 rounded-2lg',
  lg: 'size-11 px-0 py-0 rounded-2lg',
  icon: 'min-h-9 min-w-9 p-0 rounded-lg',
};

const TEXT_VARIANT: Record<NormalizedVariant, string> = {
  primary: 'text-white',
  secondary: 'text-text-primary',
  ghost: 'text-text-primary',
  danger: 'text-white',
  link: 'text-text-accent underline',
};

const TEXT_SIZE: Record<NormalizedSize, string> = {
  xs: 'text-caption-1-medium',
  small: 'text-caption-1-medium',
  medium: 'text-body-medium',
  lg: 'text-body-semibold',
  icon: 'text-body-2-medium',
};

const ICON_SIZE_PX: Record<NormalizedSize, number> = {
  xs: 14,
  small: 15,
  medium: 16,
  lg: 18,
  icon: 18,
};

const StyledSpinner = withUniwind(ActivityIndicator);

export type ButtonProps = Omit<React.ComponentPropsWithoutRef<typeof Pressable>, 'disabled'> & {
  className?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  action?: ButtonAction;
  iconOnly?: boolean;
  leadingIcon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  isDisabled?: boolean;
  disabled?: boolean;
  isLoading?: boolean;
  children?: React.ReactNode;
};

const Button = React.forwardRef<React.ComponentRef<typeof Pressable>, ButtonProps>(
  function Button(
    {
      className,
      variant,
      size,
      action,
      iconOnly = false,
      leadingIcon,
      trailingIcon,
      isDisabled,
      disabled,
      isLoading = false,
      children,
      ...props
    },
    ref
  ) {
    const resolvedVariant = normalizeVariant(variant, action);
    const resolvedSize = normalizeSize(size);
    const off = Boolean(disabled ?? isDisabled ?? isLoading);
    const ctxValue = useMemo<ButtonContextValue>(
      () => ({ variant: resolvedVariant, size: resolvedSize, isDisabled: off }),
      [resolvedVariant, resolvedSize, off]
    );

    const renderedChildren =
      typeof children === 'string' || typeof children === 'number' ? (
        <ButtonText>{String(children)}</ButtonText>
      ) : (
        children
      );

    return (
      <ButtonContext.Provider value={ctxValue}>
        <Pressable
          ref={ref}
          disabled={off}
          accessibilityRole="button"
          accessibilityState={{ disabled: off, busy: isLoading }}
          className={cx(
            'flex-row items-center justify-center web:select-none web:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring',
            CONTAINER_SIZE[resolvedSize],
            iconOnly && ICON_ONLY_SIZE[resolvedSize],
            off ? CONTAINER_DISABLED[resolvedVariant] : CONTAINER_VARIANT[resolvedVariant],
            className
          )}
          {...props}
        >
          {isLoading ? <ButtonSpinner /> : leadingIcon}
          {renderedChildren}
          {trailingIcon}
        </Pressable>
      </ButtonContext.Provider>
    );
  }
);

export type ButtonTextProps = React.ComponentPropsWithoutRef<typeof Text> & {
  className?: string;
  size?: ButtonSize;
};

const ButtonText = React.forwardRef<React.ComponentRef<typeof Text>, ButtonTextProps>(
  function ButtonText({ className, size, ...props }, ref) {
    const parent = useContext(ButtonContext);
    const resolvedSize = size ? normalizeSize(size) : parent.size;
    return (
      <Text
        ref={ref}
        maxFontSizeMultiplier={2}
        className={cx(
          'web:select-none',
          TEXT_SIZE[resolvedSize],
          parent.isDisabled && parent.variant === 'primary'
            ? 'text-button-primary-disabled-foreground'
            : TEXT_VARIANT[parent.variant],
          className
        )}
        {...props}
      />
    );
  }
);

export type ButtonSpinnerProps = React.ComponentPropsWithoutRef<typeof ActivityIndicator> & {
  className?: string;
};

const ButtonSpinner = React.forwardRef<
  React.ComponentRef<typeof ActivityIndicator>,
  ButtonSpinnerProps
>(function ButtonSpinner({ className, color, size, ...props }, ref) {
  const parent = useContext(ButtonContext);
  const accentColorClass =
    parent.variant === 'primary' || parent.variant === 'danger'
      ? 'accent-white'
      : 'accent-text-primary';

  return (
    <StyledSpinner
      ref={ref}
      size={size ?? 'small'}
      color={color}
      colorClassName={color ? undefined : accentColorClass}
      className={cx('shrink-0', className)}
      {...props}
    />
  );
});

export type ButtonIconProps = {
  as?: React.ComponentType<{ size?: number; color?: string; className?: string }>;
  className?: string;
  size?: ButtonSize | number;
  children?: React.ReactNode;
};

const ButtonIcon = React.forwardRef<React.ComponentRef<typeof View>, ButtonIconProps>(
  function ButtonIcon({ as: IconComponent, className, size, children }, ref) {
    const parent = useContext(ButtonContext);
    const px =
      typeof size === 'number'
        ? size
        : ICON_SIZE_PX[size ? normalizeSize(size) : parent.size];

    return (
      <View ref={ref} className="shrink-0 items-center justify-center">
        {IconComponent ? (
          <IconComponent
            size={px}
            className={cx(TEXT_VARIANT[parent.variant], className)}
          />
        ) : (
          children
        )}
      </View>
    );
  }
);

export type ButtonGroupProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  space?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl';
  isAttached?: boolean;
  flexDirection?: 'row' | 'column' | 'row-reverse' | 'column-reverse';
};

const GROUP_SPACE: Record<NonNullable<ButtonGroupProps['space']>, string> = {
  xs: 'gap-1',
  sm: 'gap-2',
  md: 'gap-3',
  lg: 'gap-4',
  xl: 'gap-5',
  '2xl': 'gap-6',
  '3xl': 'gap-7',
  '4xl': 'gap-8',
};

const GROUP_DIRECTION: Record<NonNullable<ButtonGroupProps['flexDirection']>, string> = {
  row: 'flex-row',
  column: 'flex-col',
  'row-reverse': 'flex-row-reverse',
  'column-reverse': 'flex-col-reverse',
};

const ButtonGroup = React.forwardRef<React.ComponentRef<typeof View>, ButtonGroupProps>(
  function ButtonGroup(
    { className, space = 'md', isAttached = false, flexDirection = 'column', ...props },
    ref
  ) {
    return (
      <View
        ref={ref}
        className={cx(
          GROUP_DIRECTION[flexDirection],
          isAttached ? 'gap-0' : GROUP_SPACE[space],
          className
        )}
        {...props}
      />
    );
  }
);

Button.displayName = 'Button';
ButtonText.displayName = 'ButtonText';
ButtonSpinner.displayName = 'ButtonSpinner';
ButtonIcon.displayName = 'ButtonIcon';
ButtonGroup.displayName = 'ButtonGroup';

export { Button, ButtonGroup, ButtonIcon, ButtonSpinner, ButtonText };
