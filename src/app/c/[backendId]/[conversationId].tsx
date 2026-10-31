import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { Typography } from 'heroui-native';
import { View } from 'react-native';
import { useT } from '../../../i18n';
import { useBackendConversations } from '../../../session/useConversations';

/** A conversation. The chat view replaces this summary. */
export default function ConversationScreen() {
  const t = useT();
  const { backendId, conversationId } = useLocalSearchParams<{ backendId: string; conversationId: string }>();
  const data = useBackendConversations(backendId);
  const item = data.conversations.find((entry) => entry.id === conversationId);
  if (!item && data.loadedAt) return <Redirect href="/" />;
  return (
    <>
      <Stack.Screen options={{ title: item?.title || t('chat.untitledConversation') }} />
      <View className="flex-1 items-center justify-center bg-background p-6">
        <Typography.Paragraph color="muted">{item?.provider}</Typography.Paragraph>
      </View>
    </>
  );
}
