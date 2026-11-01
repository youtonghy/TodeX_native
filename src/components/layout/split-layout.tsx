import { router, useSegments } from 'expo-router';
import { Button, Typography } from 'heroui-native';
import { useEffect, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useT } from '../../i18n';
import { sidebar } from '../../session/sidebar';
import { useStore } from '../../session/store';
import { useBackends } from '../../session/useBackends';
import { ConversationList } from '../conversations/conversation-list';
import { Icon } from '../icon';
import { SafeAreaView } from '../safe-area-view';
import { useOpenDetail } from './use-open-detail';
import { useWideLayout } from './use-wide-layout';

const SLIDE = { duration: 260, easing: Easing.bezier(0.22, 1, 0.36, 1) };

/** Collapses or expands the wide layout's sidebar. */
export function SidebarToggle() {
  const t = useT();
  const collapsed = useStore(sidebar.collapsed);
  return (
    <Button
      size="sm"
      variant="ghost"
      isIconOnly
      accessibilityLabel={collapsed ? t('app.expandSidebar') : t('app.collapseSidebar')}
      onPress={() => sidebar.toggle()}
    >
      <Icon name="browsers-outline" size={20} className="text-foreground" />
    </Button>
  );
}

/** Whether the conversation sidebar is shown beside the screens: a wide window, with a backend to list. */
export function useSidebarVisible(): boolean {
  const { wide } = useWideLayout();
  const { profiles } = useBackends();
  const segments = useSegments();
  return wide && profiles.length > 0 && segments[0] !== 'welcome';
}

function Sidebar({ width }: { width: number }) {
  const t = useT();
  const openDetail = useOpenDetail();
  return (
    <SafeAreaView edges={['top', 'left', 'bottom']} className="flex-1 bg-background" style={{ width }}>
      <View className="h-12 flex-row items-center gap-1 pl-4 pr-2">
        <Typography.Heading type="h5" className="flex-1" numberOfLines={1}>{t('app.name')}</Typography.Heading>
        <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('settings.backendConnections')} onPress={() => router.push('/backends')}>
          <Icon name="server-outline" size={20} className="text-foreground" />
        </Button>
        <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('sidebar.newConversation')} onPress={() => openDetail('/new')}>
          <Icon name="create-outline" size={20} className="text-foreground" />
        </Button>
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
          <Sidebar width={sidebarWidth} />
        </Animated.View>
      ) : null}
      <View className="flex-1">{children}</View>
    </View>
  );
}
