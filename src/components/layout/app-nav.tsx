import { router, type Href } from 'expo-router';
import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { Icon } from '../icon';
import { Button } from '../ui/button';

type NavItem = { href: Href; icon: ComponentProps<typeof Icon>['name']; label: MessageKey };

/** App-level pages beside the conversations, in header order. */
const NAV_ITEMS: readonly NavItem[] = [
  { href: '/kanban', icon: 'list-outline', label: 'sidebar.kanban' },
  { href: '/terminal', icon: 'terminal-outline', label: 'sidebar.terminal' },
  { href: '/backends', icon: 'server-outline', label: 'settings.backendConnections' },
];

/** The header buttons that open the app-level pages: the phone's home header and the wide layout's sidebar. */
export function AppNavButtons() {
  const t = useT();
  return (
    <View className="flex-row items-center">
      {NAV_ITEMS.map((item) => (
        <Button key={item.label} size="icon" variant="ghost" accessibilityLabel={t(item.label)} onPress={() => router.push(item.href)}>
          <Icon name={item.icon} size={20} className="text-foreground" />
        </Button>
      ))}
    </View>
  );
}
