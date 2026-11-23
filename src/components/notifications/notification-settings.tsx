import { useState } from 'react';
import { useT } from '../../i18n';
import { backgroundLink, liveActivity, notifications } from '../../session';
import type { NotificationToggleResult } from '../../session/notifications';
import { preferences, useLiveActivityPreference, useNotificationPreferences } from '../../session/preferences';
import { Notice } from '../notice';

const REFUSED_TEXT = {
  denied: 'settings.notifyDenied',
  unsupported: 'settingsPage.notifyUnsupported',
  failed: 'settingsPage.notifyFailed',
} as const;

/**
 * Settings' Notifications switches (the desktop's task and request alerts):
 * turning alerts on asks the system first. On Android with the background
 * link in the build, a second switch keeps delivering after the app is left;
 * elsewhere alerts arrive only while the app runs, which `hint` says. On
 * iOS a third switch shows the tasks as a Live Activity (Dynamic Island and
 * Lock Screen), independent of alerts.
 */
export function useNotificationSettings() {
  const t = useT();
  const { notifications: enabled, backgroundDelivery } = useNotificationPreferences();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Exclude<NotificationToggleResult, 'granted'> | null>(null);
  const background = backgroundLink.supported();
  const liveActivityOn = useLiveActivityPreference();
  const toggle = () => {
    setBusy(true);
    setRefused(null);
    void notifications.setEnabled(!enabled)
      .then((result) => setRefused(result === 'granted' ? null : result))
      .finally(() => setBusy(false));
  };
  return {
    enabled, busy, background,
    backgroundOn: enabled && backgroundDelivery,
    toggle,
    toggleBackground: () => preferences.setBackgroundDelivery(!backgroundDelivery),
    liveActivity: liveActivity.supported(),
    liveActivityOn,
    toggleLiveActivity: () => preferences.setLiveActivity(!liveActivityOn),
    hint: background ? undefined : t('settingsPage.notifyForegroundOnly'),
    refusal: refused ? <Notice status="danger" description={t(REFUSED_TEXT[refused])} /> : null,
  };
}
