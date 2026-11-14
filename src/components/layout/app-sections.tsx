import { router, useGlobalSearchParams, useSegments, type Href } from 'expo-router';
import type { ComponentProps } from 'react';
import { Pressable, View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { cx } from '../../utils/cx';
import { Icon } from '../icon';
import { Text } from '../ui/text';

type Entry = { key: string; href: Href; icon: ComponentProps<typeof Icon>['name']; label: MessageKey; segment: string; mode?: string };

/** The desktop sidebar's primary entries, in its order (home, new, scheduled, terminal, plan). */
const ENTRIES: readonly Entry[] = [
  { key: 'home', href: '/home', icon: 'home-outline', label: 'sidebar.home', segment: 'home' },
  { key: 'new', href: '/new', icon: 'add', label: 'sidebar.newConversation', segment: 'new' },
  { key: 'schedule', href: { pathname: '/new', params: { mode: 'schedule' } }, icon: 'timer-outline', label: 'schedule.create', segment: 'new', mode: 'schedule' },
  { key: 'terminal', href: '/terminal', icon: 'terminal-outline', label: 'sidebar.terminal', segment: 'terminal' },
  { key: 'kanban', href: '/kanban', icon: 'list-outline', label: 'sidebar.kanban', segment: 'kanban' },
];

/**
 * The entries above the workspaces (the desktop BoardUI DashboardSidebar primary nav), on
 * the phone's home list and in the wide layout's sidebar. The page shown now is highlighted.
 */
export function AppSections() {
  const t = useT();
  const segments = useSegments();
  const { mode } = useGlobalSearchParams<{ mode?: string }>();
  const top = segments[0];
  return (
    <View className="gap-0.5">
      {ENTRIES.map((entry) => {
        const selected = top === entry.segment
          && (entry.segment !== 'new' || (mode === 'schedule' ? entry.mode === 'schedule' : entry.mode === undefined));
        return (
          <Pressable
            key={entry.key}
            onPress={() => router.push(entry.href)}
            accessibilityRole="button"
            accessibilityLabel={t(entry.label)}
            accessibilityState={{ selected }}
            className={cx(
              'min-h-9 flex-row items-center gap-2.5 rounded-2lg px-2.5 py-1.5',
              selected
                ? 'bg-linear-to-b from-accent-500 to-accent-600 shadow-xs'
                : 'active:bg-background-secondary-hover web:hover:bg-background-secondary-hover'
            )}
          >
            <View className="size-5 items-center justify-center">
              <Icon name={entry.icon} size={17} className={selected ? 'text-white' : 'text-foreground-icon-secondary'} />
            </View>
            <Text
              variant="body-2"
              weight="medium"
              tone={selected ? 'white' : 'secondary'}
              numberOfLines={1}
              className="flex-1"
            >
              {t(entry.label)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
