import { useCallback, type ComponentProps } from 'react';
import { View } from 'react-native';
import { Icon } from './icon';
import { Toast, ToastDescription, ToastTitle, useToast } from './ui/toast';

export type NotifyStatus = 'default' | 'success' | 'warning' | 'danger';

const STATUS: Record<NotifyStatus, { icon: ComponentProps<typeof Icon>['name']; tint: string; action: 'muted' | 'success' | 'warning' | 'error' }> = {
  default: { icon: 'information-circle-outline', tint: 'text-muted-foreground', action: 'muted' },
  success: { icon: 'checkmark-circle-outline', tint: 'text-success', action: 'success' },
  warning: { icon: 'warning-outline', tint: 'text-warning', action: 'warning' },
  danger: { icon: 'alert-circle-outline', tint: 'text-destructive', action: 'error' },
};

export type Notification = { status?: NotifyStatus; title: string; description?: string };

/**
 * A short message at the top of the screen on gluestack's Toast: a status
 * icon, a title and an optional description. The returned function is stable.
 */
export function useNotify(): (notification: Notification | string) => void {
  // gluestack memoizes `show` on the provider's state setters, so it stays the same.
  const { show } = useToast();
  return useCallback((notification: Notification | string) => {
    const { status = 'default', title, description } = typeof notification === 'string' ? { title: notification } : notification;
    const { icon, tint, action } = STATUS[status];
    show({
      placement: 'top',
      duration: 4000,
      render: ({ id }) => (
        <Toast nativeID={`toast-${id}`} action={action} variant="outline" className="max-w-[420px] flex-row items-start gap-2.5 shadow-sm">
          <Icon name={icon} size={18} className={`mt-px ${tint}`} />
          <View className="min-w-0 flex-1 gap-0.5">
            <ToastTitle size="sm" className="font-medium text-foreground">{title}</ToastTitle>
            {description ? <ToastDescription size="sm" className="text-muted-foreground">{description}</ToastDescription> : null}
          </View>
        </Toast>
      ),
    });
  }, [show]);
}
