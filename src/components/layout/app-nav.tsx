import { router, type Href } from 'expo-router';
import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { notificationFeed } from '../../session/notificationFeed';
import { useStore } from '../../session/store';
import { Icon, iconSource } from '../icon';
import { Button } from '@todex/beui/beui/components/button';

type NavItem = { href: Href; icon: ComponentProps<typeof Icon>['name']; label: MessageKey; unreadDot?: boolean };

/** App-level pages in the header; home, new, scheduled, terminal and plan are entries of the list itself (`app-sections.tsx`). */
const NAV_ITEMS: readonly NavItem[] = [
  // The notification history, with an unread dot (the desktop's header bell).
  { href: '/notifications', icon: 'notifications-outline', label: 'notify.center', unreadDot: true },
  { href: '/settings', icon: 'settings-outline', label: 'app.settings' },
];

/** The header buttons that open the app-level pages: the phone's home header and the wide layout's sidebar. */
export function AppNavButtons() {
  const t = useT();
  const unread = useStore(notificationFeed.items, (items) => items.reduce((count, item) => count + (item.read ? 0 : 1), 0));
  return (
    <View className="flex-row items-center">
      {NAV_ITEMS.map((item) => {
        const dot = item.unreadDot === true && unread > 0;
        const label = dot ? `${t(item.label)}, ${t('notify.unreadCount', { count: unread })}` : t(item.label);
        return (
          <View key={item.label}>
            <Button size="icon" variant="ghost" accessibilityLabel={label} onPress={() => router.push(item.href)} icon={iconSource(item.icon)} />
            {dot ? <View pointerEvents="none" className="absolute right-2 top-2 size-2 rounded-full bg-primary" /> : null}
          </View>
        );
      })}
    </View>
  );
}
