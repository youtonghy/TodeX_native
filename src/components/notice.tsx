import type { ComponentProps, ReactNode } from 'react';
import { View } from 'react-native';
import { cx } from '../utils/cx';
import { Icon } from './icon';
import { Alert, AlertText } from './ui/alert';
import { Button } from './ui/button';

export type NoticeStatus = 'default' | 'accent' | 'success' | 'warning' | 'danger';

const STATUS: Record<
  NoticeStatus,
  { icon: ComponentProps<typeof Icon>['name']; frame: string; disc: string; tint: string }
> = {
  default: {
    icon: 'information-circle-outline',
    frame: 'border-separator-border bg-background-secondary-default',
    disc: 'bg-badge-neutral-background',
    tint: 'text-foreground-icon-secondary',
  },
  accent: {
    icon: 'information-circle',
    frame: 'border-accent-300/60 bg-notification-information-background/35',
    disc: 'bg-notification-information-background',
    tint: 'text-notification-information-foreground',
  },
  success: {
    icon: 'checkmark-circle-outline',
    frame: 'border-lime-400/50 bg-notification-success-background/35',
    disc: 'bg-notification-success-background',
    tint: 'text-notification-success-foreground',
  },
  warning: {
    icon: 'warning-outline',
    frame: 'border-amber-400/50 bg-status-yellow-background/30',
    disc: 'bg-status-yellow-background',
    tint: 'text-status-yellow-text',
  },
  danger: {
    icon: 'alert-circle-outline',
    frame: 'border-border-error-default/40 bg-background-tertiary-error',
    disc: 'bg-notification-error-background',
    tint: 'text-notification-error-foreground',
  },
};

/**
 * A BoardUI status banner: an icon in a tinted status disc, an optional title,
 * description, and any actions below it.
 */
export function Notice({ status = 'default', title, description, children, onClose, closeLabel, className }: {
  status?: NoticeStatus;
  title?: ReactNode;
  description?: ReactNode;
  /** Actions or extra content under the text. */
  children?: ReactNode;
  /** Shows a close button. */
  onClose?: () => void;
  closeLabel?: string;
  className?: string;
}) {
  const { icon, frame, disc, tint } = STATUS[status];
  return (
    <Alert
      variant={status === 'danger' ? 'destructive' : 'default'}
      className={cx('items-start gap-2.5 px-3.5 py-3 shadow-none', frame, className)}
    >
      <View className={cx('mt-0.5 size-6 shrink-0 items-center justify-center rounded-full', disc)}>
        <Icon name={icon} size={15} className={tint} />
      </View>
      <View className="min-w-0 flex-1 gap-2">
        {title || description ? (
          <View className="gap-0.5">
            {title ? <AlertText className="text-body-semibold">{title}</AlertText> : null}
            {description ? (
              <AlertText
                className={cx(
                  'text-body-2-regular',
                  status === 'danger' ? 'text-text-error-primary' : 'text-text-secondary'
                )}
              >
                {description}
              </AlertText>
            ) : null}
          </View>
        ) : null}
        {children}
      </View>
      {onClose ? (
        <Button size="icon" variant="ghost" className="-my-1.5 -mr-1.5" accessibilityLabel={closeLabel} onPress={onClose}>
          <Icon name="close" size={16} className="text-foreground-icon-secondary" />
        </Button>
      ) : null}
    </Alert>
  );
}
