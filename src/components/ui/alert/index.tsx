import React, { createContext, useContext } from 'react';
import { Text, View } from 'react-native';
import { cx } from '../../../utils/cx';

export type AlertVariant = 'default' | 'destructive';

const AlertContext = createContext<{ variant: AlertVariant }>({ variant: 'default' });

const ALERT_SURFACE: Record<AlertVariant, string> = {
  default: 'border-separator-border bg-background-primary-default',
  destructive: 'border-border-error-default/40 bg-background-tertiary-error',
};

const ALERT_TEXT: Record<AlertVariant, string> = {
  default: 'text-text-primary',
  destructive: 'text-text-error-primary',
};

export type AlertProps = React.ComponentPropsWithoutRef<typeof View> & {
  className?: string;
  variant?: AlertVariant;
};

const Alert = React.forwardRef<React.ComponentRef<typeof View>, AlertProps>(
  function Alert({ className, variant = 'default', ...props }, ref) {
    return (
      <AlertContext.Provider value={{ variant }}>
        <View
          ref={ref}
          role="alert"
          className={cx(
            'flex-row items-start gap-2.5 rounded-xl border px-3.5 py-3 shadow-card',
            ALERT_SURFACE[variant],
            className
          )}
          {...props}
        />
      </AlertContext.Provider>
    );
  }
);

export type AlertTextProps = React.ComponentPropsWithoutRef<typeof Text> & {
  className?: string;
};

const AlertText = React.forwardRef<React.ComponentRef<typeof Text>, AlertTextProps>(
  function AlertText({ className, ...props }, ref) {
    const { variant } = useContext(AlertContext);
    return (
      <Text
        ref={ref}
        maxFontSizeMultiplier={2}
        className={cx('shrink text-body-2-medium', ALERT_TEXT[variant], className)}
        {...props}
      />
    );
  }
);

export type AlertIconProps = {
  as?: React.ComponentType<{ size?: number; className?: string }>;
  className?: string;
  size?: number;
  children?: React.ReactNode;
};

const AlertIcon = React.forwardRef<React.ComponentRef<typeof View>, AlertIconProps>(
  function AlertIcon({ as: IconComponent, className, size = 16, children }, ref) {
    const { variant } = useContext(AlertContext);
    return (
      <View ref={ref} className="mt-0.5 shrink-0 items-center justify-center">
        {IconComponent ? (
          <IconComponent size={size} className={cx(ALERT_TEXT[variant], className)} />
        ) : (
          children
        )}
      </View>
    );
  }
);

Alert.displayName = 'Alert';
AlertText.displayName = 'AlertText';
AlertIcon.displayName = 'AlertIcon';

export { Alert, AlertIcon, AlertText };
