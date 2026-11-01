import type { ProviderKind } from '@todex/protocol/v2';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Button, Description, ListGroup, Separator, Typography } from 'heroui-native';
import { Fragment, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Icon } from '../components/icon';
import { useT } from '../i18n';
import { isPaired } from '../session/backends';
import { NONE_WORKSPACE_ID, orderedWorkspaces } from '../session/conversations';
import { startableProviders } from '../session/models';
import { useBackends } from '../session/useBackends';
import { useBackendConversations } from '../session/useConversations';
import { useLinkStatus } from '../session/useLinks';

function Choice({ label, description, selected, disabled, onPress }: { label: string; description?: string; selected: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <ListGroup.Item onPress={onPress} disabled={disabled} accessibilityRole="radio" accessibilityState={{ selected, disabled }}>
      <ListGroup.ItemContent>
        <ListGroup.ItemTitle className={disabled ? 'text-muted' : undefined}>{label}</ListGroup.ItemTitle>
        {description ? <ListGroup.ItemDescription numberOfLines={2}>{description}</ListGroup.ItemDescription> : null}
      </ListGroup.ItemContent>
      {selected ? <Icon name="checkmark" size={18} className="text-accent" /> : null}
    </ListGroup.Item>
  );
}

/** Start a conversation: backend, workspace (or none) and agent. It is created on the backend with its first message. */
export default function NewConversationScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ backendId?: string; workspaceId?: string }>();
  const { profiles } = useBackends();
  const paired = profiles.filter(isPaired);
  const [backendId, setBackendId] = useState(params.backendId ?? paired[0]?.id ?? '');
  const [workspaceId, setWorkspaceId] = useState(params.workspaceId ?? NONE_WORKSPACE_ID);
  const [chosenProvider, setProvider] = useState<ProviderKind | null>(null);
  const link = useLinkStatus(backendId);
  const data = useBackendConversations(backendId);
  const providers = startableProviders(link.providers);
  const provider = chosenProvider && providers.some((item) => item.id === chosenProvider && item.available)
    ? chosenProvider
    : providers.find((item) => item.available)?.id ?? null;
  const workspaces = orderedWorkspaces(data);
  const ready = link.phase === 'open' && provider !== null;

  const section = (title: string) => <Typography.Paragraph type="body-sm" weight="medium" color="muted" className="ml-2">{title}</Typography.Paragraph>;

  return (
    <>
      <Stack.Screen options={{ title: t('sidebar.newConversation') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-4 p-4 pb-10">
        {paired.length > 1 ? (
          <View className="gap-2">
            {section(t('settings.backendConnections'))}
            <ListGroup>
              {paired.map((profile, index) => (
                <Fragment key={profile.id}>
                  {index > 0 ? <Separator className="mx-4" /> : null}
                  <Choice
                    label={profile.name}
                    selected={profile.id === backendId}
                    onPress={() => { setBackendId(profile.id); setWorkspaceId(NONE_WORKSPACE_ID); setProvider(null); }}
                  />
                </Fragment>
              ))}
            </ListGroup>
          </View>
        ) : null}
        {link.phase !== 'open' ? <Description>{t('conversations.notConnected')}</Description> : null}

        <View className="gap-2">
          {section(t('chat.where'))}
          <ListGroup>
            {workspaces.map((workspace, index) => (
              <Fragment key={workspace.id}>
                {index > 0 ? <Separator className="mx-4" /> : null}
                <Choice
                  label={workspace.id === NONE_WORKSPACE_ID ? t('sidebar.noWorkspace') : workspace.name}
                  description={workspace.path || undefined}
                  selected={workspace.id === workspaceId}
                  onPress={() => setWorkspaceId(workspace.id)}
                />
              </Fragment>
            ))}
          </ListGroup>
        </View>

        <View className="gap-2">
          {section(t('chat.agent'))}
          <ListGroup>
            {providers.map((item, index) => (
              <Fragment key={item.id}>
                {index > 0 ? <Separator className="mx-4" /> : null}
                <Choice
                  label={item.displayName || item.id}
                  description={item.available ? undefined : item.unavailableReason}
                  selected={item.id === provider}
                  disabled={!item.available}
                  onPress={() => setProvider(item.id)}
                />
              </Fragment>
            ))}
          </ListGroup>
        </View>

        <Button
          isDisabled={!ready}
          onPress={() => {
            if (!provider) return;
            router.replace({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: 'new', workspaceId, provider } });
          }}
        >
          {t('common.continue')}
        </Button>
      </ScrollView>
    </>
  );
}
