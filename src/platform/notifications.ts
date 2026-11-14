import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';
import { t } from '../i18n';
import type { DeviceNotification, NotificationPermission, NotificationPresenter, NotificationTarget } from '../session/notifications';

/** Android channel for conversation alerts (high importance: they show as heads-up). */
const CHANNEL_ID = 'conversations';

const supported = () => Platform.OS === 'ios' || Platform.OS === 'android';

let channelReady: Promise<void> | null = null;

/**
 * Creates the channel. Some Android builds reject the call with a
 * NullPointerException (`getClass()` on null) while describing the channel
 * they return, after the channel itself was made; a channel that exists
 * afterwards counts as created, anything else keeps the original error.
 */
async function createChannel(): Promise<void> {
  try {
    await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: t('settings.notifications'),
      importance: AndroidImportance.HIGH,
    });
  } catch (error) {
    const created = await Notifications.getNotificationChannelAsync(CHANNEL_ID).catch(() => null);
    if (!created) throw error;
  }
}

/** Creates the Android channel once; its name follows the language at creation. */
function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return Promise.resolve();
  channelReady ??= createChannel().catch((error: unknown) => {
    channelReady = null;
    throw error;
  });
  return channelReady;
}

let handlerSet = false;

/**
 * Shows alerts while the app is in the foreground too: the notifier already
 * left out the conversation on screen. Called once at start.
 */
export function configureNotifications(): void {
  if (!supported() || handlerSet) return;
  handlerSet = true;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
}

async function requestPermission(): Promise<NotificationPermission> {
  if (!supported()) return 'unsupported';
  const allowed = (status: Notifications.NotificationPermissionsStatus) => status.granted
    || status.ios?.status === IosAuthorizationStatus.PROVISIONAL;
  const current = await Notifications.getPermissionsAsync();
  if (allowed(current)) return 'granted';
  // Android 13+ asks only once a channel exists.
  await ensureChannel();
  const asked = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
  return allowed(asked) ? 'granted' : 'denied';
}

async function present(notification: DeviceNotification): Promise<void> {
  if (!supported()) return;
  await ensureChannel();
  await Notifications.scheduleNotificationAsync({
    identifier: notification.id,
    content: {
      title: notification.title,
      body: notification.body,
      data: { backendId: notification.target.backendId, conversationId: notification.target.conversationId },
    },
    trigger: Platform.OS === 'android' ? { channelId: CHANNEL_ID } : null,
  });
}

async function dismiss(id: string): Promise<void> {
  if (!supported()) return;
  await Notifications.dismissNotificationAsync(id);
}

/** The system's notifications through `expo-notifications` (local only: the backend has no push service yet). */
export const devicePresenter: NotificationPresenter = { supported, requestPermission, present, dismiss };

function targetOf(response: Notifications.NotificationResponse | null | undefined): NotificationTarget | null {
  const data = response?.notification.request.content.data;
  const backendId = data?.backendId;
  const conversationId = data?.conversationId;
  return typeof backendId === 'string' && typeof conversationId === 'string' && backendId && conversationId ? { backendId, conversationId } : null;
}

/**
 * Calls `open` with the conversation of a tapped alert: the one that started
 * the app (cold start), then every later tap. Returns a stop function.
 */
export function onNotificationOpened(open: (target: NotificationTarget) => void): () => void {
  if (!supported()) return () => undefined;
  const initial = targetOf(Notifications.getLastNotificationResponse());
  if (initial) {
    open(initial);
    Notifications.clearLastNotificationResponse();
  }
  const subscription = Notifications.addNotificationResponseReceivedListener((response) => {
    const target = targetOf(response);
    if (!target) return;
    open(target);
    Notifications.clearLastNotificationResponse();
  });
  return () => subscription.remove();
}
