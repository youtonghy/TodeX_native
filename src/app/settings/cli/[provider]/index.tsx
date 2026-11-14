import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { ScrollView } from 'react-native';
import { Icon } from '../../../../components/icon';
import { ListGroup, ListGroupItem } from '../../../../components/list-group';
import { BackendGate, usePanelBackend } from '../../../../components/settings/backend-scope';
import { CLI_SECTION_ROUTES } from '../../../../components/settings/cli-section-routes';
import { Text } from '../../../../components/ui/text';
import { useT } from '../../../../i18n';
import { cliSections } from '../../../../session/cliSections';

/**
 * One CLI's page (the desktop's `CliAgentPage`): its sections as a list, each
 * opening its own screen, in the desktop's tab order.
 */
export default function CliPageScreen() {
  const t = useT();
  const { provider, name } = useLocalSearchParams<{ provider: string; name?: string }>();
  const backend = usePanelBackend();
  const available = backend.status.providers.some((item) => item.id === provider && item.available);
  const sections = cliSections(provider, available).flatMap((id) => {
    const route = CLI_SECTION_ROUTES[id];
    return route ? [{ id, route }] : [];
  });
  // Before the backend says which agents it offers, the list waits for it.
  if (backend.open && backend.status.providers.length && !sections.length) return <Redirect href="/settings/cli" />;
  const title = name || provider;

  return (
    <>
      <Stack.Screen options={{ title }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-5 p-4">
        {backend.profile ? <Text variant="body-2" className="text-text-secondary">{t('settingsPage.onBackend', { name: backend.profile.name })}</Text> : null}
        <BackendGate backend={backend}>
          <ListGroup>
            {sections.map(({ id, route }) => (
              <ListGroupItem
                key={id}
                prefix={<Icon name={route.icon} size={20} className="text-text-secondary" />}
                title={route.title(t, provider)}
                onPress={() => router.push(route.href(provider, title))}
                suffix={<Icon name="chevron-forward" size={16} className="text-text-secondary" />}
              />
            ))}
          </ListGroup>
        </BackendGate>
      </ScrollView>
    </>
  );
}
