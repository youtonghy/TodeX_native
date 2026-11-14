import { MANAGED_PROVIDER_AGENTS, providerDisplayName } from '@todex/protocol/v2';
import { Stack, router } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { ScrollView, View } from 'react-native';
import { ProviderIcon } from '../../../components/conversations/sidebar-icons';
import { Icon } from '../../../components/icon';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import { Notice } from '../../../components/notice';
import { useNotify } from '../../../components/notify';
import { BackendGate, BackendScopeRow, usePanelBackend } from '../../../components/settings/backend-scope';
import { Tag } from '../../../components/tag';
import { Button, ButtonText } from '../../../components/ui/button';
import { Spinner } from '../../../components/ui/spinner';
import { Text } from '../../../components/ui/text';
import { useThemeColors } from '../../../components/use-theme-colors';
import { useT } from '../../../i18n';
import { AgentProviderAccounts, isAdditiveAgent } from '../../../session/agentProviders';
import { useStore } from '../../../session/store';

/** Each agent's provider accounts on the picked backend, with the one in use. */
export default function AccountsScreen() {
  const t = useT();
  const notify = useNotify();
  const backend = usePanelBackend();
  const accounts = useMemo(() => new AgentProviderAccounts(backend.api, notify), [backend.api, notify]);
  const state = useStore(accounts.state);
  const [iconColor] = useThemeColors(['foreground']);
  const { open } = backend;
  const { epoch } = backend.status;
  const listed = MANAGED_PROVIDER_AGENTS.filter((agent) => state.agents[agent]);
  useEffect(() => () => accounts.dispose(), [accounts]);
  useEffect(() => {
    if (open) void accounts.refresh();
  }, [accounts, open, epoch]);

  return (
    <>
      <Stack.Screen options={{ title: t('cliPage.tabAccounts') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-5 p-4">
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          {state.loading ? (
            <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={t('cli.reading')} /></View>
          ) : state.error ? (
            <Notice status="danger" title={t('ap.readFailed')} description={state.error}>
              <View className="flex-row">
                <Button size="sm" variant="secondary" onPress={() => { void accounts.refresh(); }}><ButtonText>{t('cliSettings.retry')}</ButtonText></Button>
              </View>
            </Notice>
          ) : listed.length ? (
            <ListGroup>
              {listed.map((agent) => {
                const bucket = state.agents[agent];
                const live = bucket?.live;
                const selection = live?.kind === 'additive' ? live.selection : null;
                const currentId = isAdditiveAgent(agent) ? selection?.providerId : bucket?.currentProviderId;
                const current = bucket?.providers.find((profile) => profile.id === currentId);
                return (
                  <ListGroupItem
                    key={agent}
                    prefix={<ProviderIcon provider={agent} color={iconColor ?? 'transparent'} size={20} />}
                    title={providerDisplayName(agent)}
                    description={current ? current.name : bucket?.providers.length ? undefined : t('ap.noProviders')}
                    onPress={() => router.push({ pathname: '/settings/accounts/[agent]', params: { agent } })}
                    suffix={(
                      <View className="flex-row items-center gap-1.5">
                        {bucket?.providers.length ? <Tag>{bucket.providers.length}</Tag> : null}
                        <Icon name="chevron-forward" size={16} className="text-text-secondary" />
                      </View>
                    )}
                  />
                );
              })}
            </ListGroup>
          ) : <Text variant="body-2" className="text-text-secondary">{t('ap.unsupported')}</Text>}
        </BackendGate>
      </ScrollView>
    </>
  );
}
