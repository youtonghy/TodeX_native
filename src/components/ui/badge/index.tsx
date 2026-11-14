import React, { createContext, useContext } from 'react';
import { Text, View } from 'react-native';
import { cx } from '../../../utils/cx';

export type BadgeVariant = 'default' | 'secondary' | 'destructive' | 'outline';

const BadgeContext = createContext<{ variant: BadgeVariant }>({ variant: 'default' });

const BADGE_SURFACE: Record<BadgeVariant, string> = {
  default: 'bg-badge-new-background',
  secondary: 'bg-badge-neutral-background',
  destructive: 'bg-status-rose-background',
  outline: 'border border-separator-border bg-transparent',
};

const BADGE_TEXT: Record<BadgeVariant, string> = {
  default: 'text-badge-new-text',
  secondary: 'text-text-secondary',
  destructive: 'text-status-rose-text',
  outline: 'text-text-primary',
};

export type BadgeProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  variant?: BadgeVariant;
};

const Badge = React.forwardRef<React.ComponentRef<typeof View>, BadgeProps>(
  function Badge({ children, variant = 'default', className, ...props }, ref) {
    return (
      <BadgeContext.Provider value={{ variant }}>
        <View
          ref={ref}
          className={cx(
            'flex-row items-center justify-center rounded-md px-2 py-0.5',
            BADGE_SURFACE[variant],
            className
          )}
          {...props}
        >
          {children}
        </View>
      </BadgeContext.Provider>
    );
  }
);

export type BadgeTextProps = React.ComponentPropsWithoutRef<typeof Text> & {
  className?: string;
};

const BadgeText = React.forwardRef<React.ComponentRef<typeof Text>, BadgeTextProps>(
  function BadgeText({ children, className, ...props }, ref) {
    const { variant } = useContext(BadgeContext);
    return (
      <Text
        ref={ref}
        maxFontSizeMultiplier={2}
        className={cx(
          'text-caption-1-medium tracking-normal uppercase',
          BADGE_TEXT[variant],
          className
        )}
        {...props}
      >
        {children}
      </Text>
    );
  }
);

export type BadgeIconProps = {
  as?: React.ComponentType<{ size?: number; className?: string }>;
  className?: string;
  size?: number;
  children?: React.ReactNode;
};

const BadgeIcon = React.forwardRef<React.ComponentRef<typeof View>, BadgeIconProps>(
  function BadgeIcon({ as: IconComponent, className, size = 12, children }, ref) {
    const { variant } = useContext(BadgeContext);
    return (
      <View ref={ref} className="shrink-0 items-center justify-center">
        {IconComponent ? (
          <IconComponent size={size} className={cx(BADGE_TEXT[variant], className)} />
        ) : (
          children
        )}
      </View>
    );
  }
);

export type ChipTone = 'neutral' | 'accent' | 'blue' | 'success' | 'lime' | 'warning' | 'yellow' | 'danger' | 'rose';

const CHIP_SURFACE: Record<ChipTone, string> = {
  neutral: 'bg-badge-neutral-background',
  accent: 'bg-badge-new-background',
  blue: 'bg-status-blue-background',
  success: 'bg-status-lime-background',
  lime: 'bg-status-lime-background',
  warning: 'bg-status-yellow-background',
  yellow: 'bg-status-yellow-background',
  danger: 'bg-status-rose-background',
  rose: 'bg-status-rose-background',
};

const CHIP_TEXT: Record<ChipTone, string> = {
  neutral: 'text-text-secondary',
  accent: 'text-badge-new-text',
  blue: 'text-status-blue-text',
  success: 'text-status-lime-text',
  lime: 'text-status-lime-text',
  warning: 'text-status-yellow-text',
  yellow: 'text-status-yellow-text',
  danger: 'text-status-rose-text',
  rose: 'text-status-rose-text',
};

export type ChipProps = React.ComponentPropsWithoutRef<typeof View> & {
  tone?: ChipTone;
  label?: React.ReactNode;
  className?: string;
  textClassName?: string;
};

const Chip = React.forwardRef<React.ComponentRef<typeof View>, ChipProps>(
  function Chip({ tone = 'neutral', label, children, className, textClassName, ...props }, ref) {
    const content = label ?? children;
    return (
      <View
        ref={ref}
        className={cx(
          'flex-row items-center justify-center self-center rounded-md px-2 py-0.5',
          CHIP_SURFACE[tone],
          className
        )}
        {...props}
      >
        {typeof content === 'string' || typeof content === 'number' ? (
          <Text
            maxFontSizeMultiplier={2}
            numberOfLines={1}
            className={cx('text-caption-1-medium', CHIP_TEXT[tone], textClassName)}
          >
            {content}
          </Text>
        ) : (
          content
        )}
      </View>
    );
  }
);

Badge.displayName = 'Badge';
BadgeText.displayName = 'BadgeText';
BadgeIcon.displayName = 'BadgeIcon';
Chip.displayName = 'Chip';

export { Badge, BadgeIcon, BadgeText, Chip };
