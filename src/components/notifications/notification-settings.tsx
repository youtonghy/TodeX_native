import { useState } from 'react';
import { useT } from '../../i18n';
import { backgroundLink, notifications } from '../../session';
import type { NotificationToggleResult } from '../../session/notifications';
import { preferences, useNotificationPreferences } from '../../session/preferences';
import { ListGroup, ListGroupItem } from '../list-group';
import { Notice } from '../notice';
import { SettingsSection } from '../settings/section';
import { Switch } from '../ui/switch';

const REFUSED_TEXT = {
  denied: 'settings.notifyDenied',
  unsupported: 'settingsPage.notifyUnsupported',
  failed: 'settingsPage.notifyFailed',
} as const;

/**
 * Settings' Notifications section (the desktop's task and request alerts):
 * turning alerts on asks the system first. On Android with the background
 * link in the build, a second switch keeps delivering after the app is left;
 * elsewhere alerts arrive only while the app runs, which the hint says.
 */
export function NotificationSettings() {
  const t = useT();
  const { notifications: enabled, backgroundDelivery } = useNotificationPreferences();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Exclude<NotificationToggleResult, 'granted'> | null>(null);
  const background = backgroundLink.supported();

  const toggle = () => {
    setBusy(true);
    setRefused(null);
    void notifications.setEnabled(!enabled)
      .then((result) => setRefused(result === 'granted' ? null : result))
      .finally(() => setBusy(false));
  };

  return (
    <SettingsSection title={t('settings.notifications')} hint={background ? undefined : t('settingsPage.notifyForegroundOnly')}>
      <ListGroup>
        <ListGroupItem
          title={t('settings.notifyTaskDone')}
          description={t('settings.notifyTaskDoneHint')}
          suffix={<Switch accessibilityLabel={t('settings.notifyTaskDone')} value={enabled} isDisabled={busy} onToggle={toggle} />}
        />
        {background ? (
          <ListGroupItem
            title={t('settingsPage.notifyBackground')}
            description={t('settingsPage.notifyBackgroundHint')}
            suffix={(
              <Switch
                accessibilityLabel={t('settingsPage.notifyBackground')}
                value={enabled && backgroundDelivery}
                isDisabled={!enabled}
                onToggle={() => preferences.setBackgroundDelivery(!backgroundDelivery)}
              />
            )}
          />
        ) : null}
      </ListGroup>
      {refused ? <Notice status="danger" description={t(REFUSED_TEXT[refused])} /> : null}
    </SettingsSection>
  );
}
