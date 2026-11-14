import { Redirect, Stack } from 'expo-router';
import { View } from 'react-native';
import { ConversationList } from '../components/conversations/conversation-list';
import { Icon } from '../components/icon';
import { AppNavButtons } from '../components/layout/app-nav';
import { useWideLayout } from '../components/layout/use-wide-layout';
import { Text } from '../components/ui/text';
import { useT } from '../i18n';
import { useBackends } from '../session/useBackends';

/** The wide layout's detail pane before a conversation is chosen: the sidebar holds the list. */
function NoConversation() {
  const t = useT();
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-background p-6">
      <Stack.Screen options={{ title: '', headerTransparent: false, headerShadowVisible: false }} />
      <Icon name="chatbubbles-outline" size={40} className="text-muted-foreground" />
      <Text className="text-center text-muted-foreground">{t('app.noConversationSelected')}</Text>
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
          headerRight: () => <AppNavButtons />,
        }}
      />
      <ConversationList />
    </>
  );
}
