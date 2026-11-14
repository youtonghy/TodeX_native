import { useCallback, type ComponentProps } from 'react';
import { View } from 'react-native';
import { cx } from '../utils/cx';
import { Icon } from './icon';
import { Toast, ToastDescription, ToastTitle, useToast } from './ui/toast';

export type NotifyStatus = 'default' | 'success' | 'warning' | 'danger';

const STATUS: Record<
  NotifyStatus,
  { icon: ComponentProps<typeof Icon>['name']; disc: string; tint: string; action: 'muted' | 'success' | 'warning' | 'error' }
> = {
  default: {
    icon: 'information-circle-outline',
    disc: 'bg-notification-information-background',
    tint: 'text-notification-information-foreground',
    action: 'muted',
  },
  success: {
    icon: 'checkmark-circle-outline',
    disc: 'bg-notification-success-background',
    tint: 'text-notification-success-foreground',
    action: 'success',
  },
  warning: {
    icon: 'warning-outline',
    disc: 'bg-status-yellow-background',
    tint: 'text-status-yellow-text',
    action: 'warning',
  },
  danger: {
    icon: 'alert-circle-outline',
    disc: 'bg-notification-error-background',
    tint: 'text-notification-error-foreground',
    action: 'error',
  },
};

export type Notification = { status?: NotifyStatus; title: string; description?: string };

/**
 * A BoardUI floating toast notification at the top of the screen: a status
 * disc icon, title, and optional description. The returned function is stable.
 */
export function useNotify(): (notification: Notification | string) => void {
  const { show } = useToast();
  return useCallback((notification: Notification | string) => {
    const { status = 'default', title, description } = typeof notification === 'string' ? { title: notification } : notification;
    const { icon, disc, tint, action } = STATUS[status];
    show({
      placement: 'top',
      duration: 4000,
      render: ({ id }) => (
        <Toast
          nativeID={`toast-${id}`}
          action={action}
          variant="outline"
          className="max-w-[420px] flex-row items-center gap-3 rounded-notification-card border border-separator-border bg-background-primary-default px-3.5 py-3 shadow-dropdown"
        >
          <View className={cx('size-7 shrink-0 items-center justify-center rounded-full', disc)}>
            <Icon name={icon} size={16} className={tint} />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <ToastTitle size="sm" className="text-body-medium text-text-primary">
              {title}
            </ToastTitle>
            {description ? (
              <ToastDescription size="sm" className="text-body-2-regular text-text-secondary">
                {description}
              </ToastDescription>
            ) : null}
          </View>
        </Toast>
      ),
    });
  }, [show]);
}
