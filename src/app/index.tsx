import { Redirect, Stack, router } from 'expo-router';
import { Button, Typography } from 'heroui-native';
import { FAB } from 'heroui-native-pro/fab';
import { View } from 'react-native';
import { ConversationList } from '../components/conversations/conversation-list';
import { Icon } from '../components/icon';
import { useWideLayout } from '../components/layout/use-wide-layout';
import { useOpenDetail } from '../components/layout/use-open-detail';
import { useT } from '../i18n';
import { useBackends } from '../session/useBackends';

/** The wide layout's detail pane before a conversation is chosen: the sidebar holds the list. */
function NoConversation() {
  const t = useT();
  const openDetail = useOpenDetail();
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-background p-6">
      <Stack.Screen options={{ title: '', headerTransparent: false, headerShadowVisible: false }} />
      <Icon name="chatbubbles-outline" size={40} className="text-muted" />
      <Typography.Paragraph color="muted" className="text-center">{t('app.noConversationSelected')}</Typography.Paragraph>
      <Button variant="secondary" onPress={() => openDetail('/new')}>{t('sidebar.newConversation')}</Button>
    </View>
  );
}

/** Home: every backend's workspaces and conversations (on a phone; the wide layout shows them in its sidebar). */
export default function HomeScreen() {
  const t = useT();
  const { profiles } = useBackends();
  const { wide } = useWideLayout();
  if (!profiles.length) return <Redirect href="/welcome" />;
  if (wide) return <NoConversation />;

  return (
    <>
      <Stack.Screen
        options={{
          title: t('app.name'),
          headerRight: () => (
            <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('settings.backendConnections')} onPress={() => router.push('/backends')}>
              <Icon name="server-outline" size={20} className="text-foreground" />
            </Button>
          ),
        }}
      />
      <ConversationList />
      <FAB className="absolute bottom-8 right-6">
        <FAB.Trigger accessibilityLabel={t('sidebar.newConversation')}>
          <Icon name="add" size={26} className="text-accent-foreground" />
        </FAB.Trigger>
        <FAB.Portal>
          <FAB.Overlay />
          <FAB.Content>
            <FAB.Item onPress={() => router.push('/new')}>
              <Icon name="chatbubble-ellipses-outline" size={16} className="text-foreground" />
              <FAB.ItemLabel>{t('sidebar.newConversation')}</FAB.ItemLabel>
            </FAB.Item>
            <FAB.Item onPress={() => router.push('/backends/add')}>
              <Icon name="server-outline" size={16} className="text-foreground" />
              <FAB.ItemLabel>{t('settings.addBackend')}</FAB.ItemLabel>
            </FAB.Item>
          </FAB.Content>
        </FAB.Portal>
      </FAB>
    </>
  );
}
