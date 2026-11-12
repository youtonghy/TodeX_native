import { MANAGED_PROVIDER_AGENTS } from '@todex/protocol/v2';
import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Icon } from '../../../components/icon';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import { BackendGate, usePanelBackend } from '../../../components/settings/backend-scope';
import { CliInstructionsEditor } from '../../../components/settings/cli-instructions';
import { CliSettingsForm } from '../../../components/settings/cli-settings-form';
import { Tabs, TabsTrigger, TabsTriggerText } from '../../../components/ui/tabs';
import { Text } from '../../../components/ui/text';
import { useT } from '../../../i18n';
import { CLI_SETTINGS, hasCliSettings } from '../../../session/cliSettings';

type Tab = 'form' | 'env' | 'instructions';

/**
 * One CLI's page (the desktop's `CliAgentPage`): its settings form, its
 * environment variables and its global instructions as tabs, and a link to
 * its provider accounts. The plugin, raw-file and cleanup tabs stay on the
 * desktop.
 */
export default function CliPageScreen() {
  const t = useT();
  const { provider, name } = useLocalSearchParams<{ provider: string; name?: string }>();
  const backend = usePanelBackend();
  const schema = hasCliSettings(provider) ? CLI_SETTINGS[provider] : undefined;
  const tabs: Tab[] = schema ? [...(schema.groups.length ? ['form' as const] : []), ...(schema.envPath ? ['env' as const] : []), 'instructions'] : [];
  const [picked, setPicked] = useState<Tab | undefined>(undefined);
  const tab = picked && tabs.includes(picked) ? picked : tabs[0];
  if (!schema || !tab) return <Redirect href="/settings/cli" />;
  const hasAccounts = MANAGED_PROVIDER_AGENTS.some((agent) => agent === provider);
  const instructionsLabel = provider === 'claude-code' ? 'CLAUDE.md' : 'AGENTS.md';
  const labels: Record<Tab, string> = { form: t('cliSettings.tabForm'), env: t('cliSettings.tabEnv'), instructions: instructionsLabel };

  return (
    <>
      <Stack.Screen options={{ title: name || schema.name }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        {backend.profile ? <Text size="sm" className="text-muted-foreground">{t('settingsPage.onBackend', { name: backend.profile.name })}</Text> : null}
        <BackendGate backend={backend}>
          {hasAccounts ? (
            <ListGroup>
              <ListGroupItem
                prefix={<Icon name="key-outline" size={20} className="text-muted-foreground" />}
                title={t('cliPage.tabAccounts')}
                onPress={() => router.push({ pathname: '/settings/accounts/[agent]', params: { agent: provider } })}
                suffix={<Icon name="chevron-forward" size={16} className="text-muted-foreground" />}
              />
            </ListGroup>
          ) : null}
          {tabs.length > 1 ? (
            <Tabs value={tab} onValueChange={(next) => setPicked(tabs.find((item) => item === next))}>
              {tabs.map((item) => (
                <TabsTrigger key={item} value={item} className="flex-1">
                  <TabsTriggerText>{labels[item]}</TabsTriggerText>
                </TabsTrigger>
              ))}
            </Tabs>
          ) : null}
          {/* The form and the environment edit one draft, so one editor serves both tabs. */}
          <View className={tab === 'instructions' ? 'hidden' : ''}>
            {tabs.includes('form') || tabs.includes('env') ? (
              <CliSettingsForm key={backend.profile?.id} schema={schema} api={backend.api} view={tab === 'env' ? 'env' : 'form'} />
            ) : null}
          </View>
          {/* Kept mounted (hidden) so an unsaved draft survives a look at another tab. */}
          <View className={tab === 'instructions' ? '' : 'hidden'}>
            <CliInstructionsEditor key={backend.profile?.id} provider={schema.provider} api={backend.api} />
          </View>
        </BackendGate>
      </ScrollView>
    </>
  );
}
