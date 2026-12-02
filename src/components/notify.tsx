import { useCallback } from 'react';
import { toast, type ToastStatus } from '@todex/beui/beui/components/toast';
import { notificationFeed, type FeedStatus } from '../session/notificationFeed';

export type NotifyStatus = 'default' | 'success' | 'warning' | 'danger';

// beUI's toasts have no warning status; a warning reads as an error-coloured notice.
const STATUS: Record<NotifyStatus, ToastStatus> = {
  default: 'neutral',
  success: 'success',
  warning: 'error',
  danger: 'error',
};

// The history's status of each notice, as the desktop's toast store maps its variants (a warning is neutral there).
const FEED_STATUS: Record<NotifyStatus, FeedStatus> = {
  default: 'neutral',
  success: 'success',
  warning: 'neutral',
  danger: 'error',
};

export type Notification = {
  status?: NotifyStatus;
  title: string;
  description?: string;
  /** A button on the toast (the history keeps only the text). */
  action?: { label: string; onPress: () => void };
  /** How long the toast stays, in milliseconds (beUI's default otherwise). */
  duration?: number;
};

/** Shows a beUI toast (the `Toaster` sits in AppProviders); every notice also lands in the notification history, as on the desktop. */
export function notify(notification: Notification | string): void {
  const { status = 'default', title, description, action, duration } = typeof notification === 'string' ? { title: notification } : notification;
  toast(title, { status: STATUS[status], description, ...(action ? { action } : {}), ...(duration !== undefined ? { duration } : {}) });
  notificationFeed.add({ kind: 'system', status: FEED_STATUS[status], title, description: description ?? '' });
}

/** `notify` as a hook, for components written against it; the function is stable. */
export function useNotify(): (notification: Notification | string) => void {
  return useCallback((notification: Notification | string) => notify(notification), []);
}
