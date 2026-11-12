import { usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { onNotificationOpened } from '../../platform/notifications';
import { notifications } from '../../session';
import { useOpenDetail } from '../layout/use-open-detail';

const CONVERSATION_PATH = /^\/c\/([^/]+)\/([^/]+)$/;

/**
 * Connects device alerts to navigation, rendering nothing: it tells the
 * notifier which conversation is on screen (no alerts for it), and opens the
 * conversation of a tapped alert, also the one that started the app.
 */
export function NotificationBridge() {
  const pathname = usePathname();
  const openDetail = useOpenDetail();
  const openRef = useRef(openDetail);

  useEffect(() => {
    openRef.current = openDetail;
  }, [openDetail]);

  useEffect(() => {
    const match = CONVERSATION_PATH.exec(pathname);
    const backendId = match?.[1] ? decodeURIComponent(match[1]) : '';
    const conversationId = match?.[2] ? decodeURIComponent(match[2]) : '';
    // A draft (`new`) is not a conversation yet.
    notifications.viewed.set(backendId && conversationId && conversationId !== 'new' ? { backendId, conversationId } : null);
  }, [pathname]);

  useEffect(() => onNotificationOpened(({ backendId, conversationId }) => {
    openRef.current({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId } });
  }), []);

  return null;
}
