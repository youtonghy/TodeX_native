import { useSegments } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useT } from '../../i18n';
import { useShortcuts } from '../../session/shortcuts';
import { sidebar } from '../../session/sidebar';
import { useStore } from '../../session/store';
import { useHasBackendsOrGroups } from '../../session/useMeshGroups';
import { ConversationList } from '../conversations/conversation-list';
import { ListOnScreen } from '../conversations/sidebar-icons';
import { iconSource } from '../icon';
import { SafeAreaView } from '../safe-area-view';
import { AppNavButtons } from './app-nav';
import { useWideLayout } from './use-wide-layout';
import { Button } from '@todex/beui/beui/components/button';
import { Heading } from '../text';

const SLIDE = { duration: 260, easing: Easing.bezier(0.22, 1, 0.36, 1) };

/** Collapses or expands the wide layout's sidebar. */
export function SidebarToggle() {
  const t = useT();
  const collapsed = useStore(sidebar.collapsed);
  return (
    <Button size="icon" variant="ghost" accessibilityLabel={collapsed ? t('app.expandSidebar') : t('app.collapseSidebar')} onPress={() => sidebar.toggle()} icon={iconSource('browsers-outline')} />
  );
}

/** Whether the conversation sidebar is shown beside the screens: a wide window, with a backend or group to list. */
export function useSidebarVisible(): boolean {
  const { wide } = useWideLayout();
  const hasAny = useHasBackendsOrGroups();
  const segments = useSegments();
  return wide && hasAny && segments[0] !== 'welcome';
}

function Sidebar({ width }: { width: number }) {
  const t = useT();
  return (
    <SafeAreaView edges={['top', 'left', 'bottom']} className="flex-1 bg-background" style={{ width }}>
      <View className="h-12 flex-row items-center gap-1 pl-4 pr-2">
        <Heading size="md" className="flex-1" numberOfLines={1}>{t('app.name')}</Heading>
        <AppNavButtons />
        <SidebarToggle />
      </View>
      <ConversationList inSidebar />
    </SafeAreaView>
  );
}

/**
 * iPad and unfolded-phone layout: the workspaces and conversations in a
 * collapsible column beside the navigation stack. Narrow windows get the stack alone.
 */
export function SplitLayout({ children }: { children: ReactNode }) {
  const visible = useSidebarVisible();
  const { sidebarWidth } = useWideLayout();
  const collapsed = useStore(sidebar.collapsed);
  const open = visible && !collapsed;
  // The desktop's Mod+B.
  useShortcuts({ toggleSidebar: () => sidebar.toggle() }, visible);
  const shown = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    shown.value = withTiming(open ? 1 : 0, SLIDE);
  }, [open, shown]);
  const column = useAnimatedStyle(() => ({ width: shown.value * sidebarWidth }));

  return (
    <View className="flex-1 flex-row bg-background">
      {visible ? (
        // Kept mounted while collapsed so the search and scroll position survive.
        <Animated.View
          style={column}
          className={open ? 'overflow-hidden border-r border-border' : 'overflow-hidden'}
          pointerEvents={open ? 'auto' : 'none'}
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
        >
          <ListOnScreen value={open}>
            <Sidebar width={sidebarWidth} />
          </ListOnScreen>
        </Animated.View>
      ) : null}
      {/* Screens keep clear of side insets: the iPhone Duo's cover screen has its camera and a column of status
          icons along the right edge. A native safe area counts only what its view overlaps, so beside the open
          sidebar the left one is 0, and views inside (the workbench column) add nothing again. */}
      <SafeAreaView edges={['left', 'right']} className="flex-1 bg-background">{children}</SafeAreaView>
    </View>
  );
}
