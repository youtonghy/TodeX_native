import { router, useSegments, type Href } from 'expo-router';
import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { TreeRow } from '../conversations/conversation-row';
import { Icon } from '../icon';
import { Text } from '../text';

type Entry = { key: string; href: Href; icon: ComponentProps<typeof Icon>['name']; label: MessageKey; segment: string; mode?: string };

/** The desktop sidebar's primary entries, in its order (home, new, scheduled, private, terminal, plan). */
const ENTRIES: readonly Entry[] = [
  { key: 'home', href: '/home', icon: 'home-outline', label: 'sidebar.home', segment: 'home' },
  { key: 'new', href: '/new', icon: 'add', label: 'sidebar.newConversation', segment: 'new' },
  { key: 'schedule', href: { pathname: '/new', params: { mode: 'schedule' } }, icon: 'timer-outline', label: 'schedule.create', segment: 'new', mode: 'schedule' },
  { key: 'private', href: { pathname: '/new', params: { mode: 'private' } }, icon: 'eye-off-outline', label: 'private.create', segment: 'new', mode: 'private' },
  { key: 'terminal', href: '/terminal', icon: 'terminal-outline', label: 'sidebar.terminal', segment: 'terminal' },
  { key: 'kanban', href: '/kanban', icon: 'list-outline', label: 'sidebar.kanban', segment: 'kanban' },
];

/**
 * The entries above the workspaces (the desktop sidebar's primary nav), on
 * the phone's home list and in the wide layout's sidebar. The page shown
 * now is marked.
 */
export function AppSections() {
  const t = useT();
  const segments = useSegments();
  const top = segments[0];
  return (
    <View>
      {ENTRIES.map((entry) => {
        // "New", "Scheduled" and "Private" share a screen; only the first is marked, the screen tells them apart.
        const selected = top === entry.segment && entry.mode === undefined;
        return (
          <TreeRow key={entry.key} depth={0} selected={selected} onPress={() => router.push(entry.href)} accessibilityLabel={t(entry.label)}>
            <View className="size-5 items-center justify-center">
              <Icon name={entry.icon} size={18} className={selected ? 'text-foreground' : 'text-muted'} />
            </View>
            <Text size="sm" numberOfLines={1} className={`flex-1 font-medium ${selected ? 'text-foreground' : 'text-muted'}`}>{t(entry.label)}</Text>
          </TreeRow>
        );
      })}
    </View>
  );
}
