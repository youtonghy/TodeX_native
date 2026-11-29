import { useCallback } from 'react';
import { toast, type ToastStatus } from '@todex/beui/beui/components/toast';

export type NotifyStatus = 'default' | 'success' | 'warning' | 'danger';

// beUI's toasts have no warning status; a warning reads as an error-coloured notice.
const STATUS: Record<NotifyStatus, ToastStatus> = {
  default: 'neutral',
  success: 'success',
  warning: 'error',
  danger: 'error',
};

export type Notification = { status?: NotifyStatus; title: string; description?: string };

/** Shows a beUI toast (the `Toaster` sits in AppProviders). */
export function notify(notification: Notification | string): void {
  const { status = 'default', title, description } = typeof notification === 'string' ? { title: notification } : notification;
  toast(title, { status: STATUS[status], description });
}

/** `notify` as a hook, for components written against it; the function is stable. */
export function useNotify(): (notification: Notification | string) => void {
  return useCallback((notification: Notification | string) => notify(notification), []);
}
