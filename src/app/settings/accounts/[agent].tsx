import { MANAGED_PROVIDER_AGENTS, providerDisplayName, type AgentProviderProfile, type ManagedProviderAgent } from '@todex/protocol/v2';
import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Dialog } from '../../../components/dialog';
import { Icon } from '../../../components/icon';
import { ListGroup } from '../../../components/list-group';
import { Notice } from '../../../components/notice';
import { useNotify } from '../../../components/notify';
import { BackendGate, BackendScopeRow, usePanelBackend } from '../../../components/settings/backend-scope';
import { ProviderEditor } from '../../../components/settings/provider-editor';
import { Tag } from '../../../components/tag';
import { Button, ButtonText } from '../../../components/ui/button';
import { Spinner } from '../../../components/ui/spinner';
import { Text } from '../../../components/ui/text';
import { useT } from '../../../i18n';
import { AgentProviderAccounts, isAdditiveAgent, providerBaseUrl, providerModelIds } from '../../../session/agentProviders';
import { useStore } from '../../../session/store';

type Editor = { kind: 'new' } | { kind: 'edit'; profile: AgentProviderProfile } | null;
type Confirm = { action: 'activate' | 'delete'; profile: AgentProviderProfile } | null;

function managedAgent(value: string | undefined): ManagedProviderAgent | undefined {
  return MANAGED_PROVIDER_AGENTS.find((agent) => agent === value);
}

/** One agent's provider accounts on the picked backend (the desktop's `AgentProvidersPanel`). */
export default function AgentAccountsScreen() {
  const t = useT();
  const notify = useNotify();
  const params = useLocalSearchParams<{ agent: string }>();
  const agent = managedAgent(params.agent);
  const backend = usePanelBackend();
  const accounts = useMemo(() => new AgentProviderAccounts(backend.api, notify), [backend.api, notify]);
  const state = useStore(accounts.state);
  // An editor belongs to the backend it was opened on; switching backend closes it.
  const [editing, setEditing] = useState<{ owner: AgentProviderAccounts; editor: Editor } | null>(null);
  const editor = editing?.owner === accounts ? editing.editor : null;
  const setEditor = (next: Editor) => setEditing({ owner: accounts, editor: next });
  const [confirm, setConfirm] = useState<Confirm>(null);
  const { open } = backend;
  const { epoch } = backend.status;
  useEffect(() => () => accounts.dispose(), [accounts]);
  useEffect(() => {
    if (open) void accounts.refresh();
  }, [accounts, open, epoch]);

  if (!agent) return <Redirect href="/settings/accounts" />;
  const name = providerDisplayName(agent);
  const bucket = state.agents[agent];
  const additive = bucket?.mode === 'additive';
  const live = bucket?.live;
  const selection = live?.kind === 'additive' ? live.selection : null;
  const liveMismatch = live?.kind === 'exclusive' && live.configured && !live.matchesCurrent;

  /** What confirming does to the agent's config. */
  const confirmBody = ({ action, profile }: NonNullable<Confirm>): string => {
    if (action === 'activate') return agent === 'claude-code' ? t('ap.activateConfirmClaude') : t('ap.activateConfirmOther', { agent: name });
    if (isAdditiveAgent(agent)) return t('ap.deleteConfirmAdditive', { agent: name });
    return agent === 'claude-code' && bucket?.currentProviderId === profile.id ? t('ap.deleteConfirmCurrentClaude') : t('ap.deleteConfirmProfileOnly');
  };

  const content = () => {
    if (state.loading) return <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={t('cli.reading')} /></View>;
    if (state.error) {
      return (
        <Notice status="danger" title={t('ap.readFailed')} description={state.error}>
          <View className="flex-row">
            <Button size="sm" variant="secondary" onPress={() => { void accounts.refresh(); }}><ButtonText>{t('cliSettings.retry')}</ButtonText></Button>
          </View>
        </Notice>
      );
    }
    if (!bucket) return <Text size="sm" className="text-muted-foreground">{t('ap.unsupported')}</Text>;
    if (editor) {
      return (
        <ProviderEditor
          key={editor.kind === 'edit' ? editor.profile.id : 'new'}
          agent={agent}
          profile={editor.kind === 'edit' ? editor.profile : undefined}
          busy={Boolean(state.busy)}
          onCancel={() => setEditor(null)}
          onSave={(id, input) => { void accounts.save(agent, id, input).then((saved) => { if (saved) setEditor(null); }); }}
        />
      );
    }
    return (
      <>
        <Text size="sm" className="text-muted-foreground">{t(isAdditiveAgent(agent) ? 'ap.globalNoteAdditive' : 'ap.globalNote')}</Text>
        {liveMismatch ? <Notice status="warning" description={t('settingsPage.liveMismatch')} /> : null}
        {bucket.providers.length ? (
          <ListGroup>
            {bucket.providers.map((profile) => {
              const isCurrent = !additive && bucket.currentProviderId === profile.id;
              const isDefault = selection?.providerId === profile.id;
              const modelIds = providerModelIds(agent, profile.settingsConfig);
              const working = state.busy === `activate:${profile.id}` || state.busy === `delete:${profile.id}`;
              return (
                <View key={profile.id} className="gap-2 px-4 py-3">
                  <View className="flex-row items-center gap-2">
                    <View className="min-w-0 flex-1 gap-0.5">
                      <View className="flex-row flex-wrap items-center gap-1.5">
                        <Text numberOfLines={1} className="font-medium">{profile.name}</Text>
                        {isCurrent ? <Tag tone="success">{t('ap.active')}</Tag> : null}
                        {isDefault ? <Tag tone="success">{t('ap.default')}</Tag> : null}
                      </View>
                      <Text size="sm" numberOfLines={1} className="text-muted-foreground">{providerBaseUrl(agent, profile.settingsConfig) || profile.id}</Text>
                    </View>
                    {working ? <Spinner size="small" /> : null}
                  </View>
                  {additive && modelIds.length ? (
                    <View className="flex-row flex-wrap gap-1">
                      {modelIds.map((modelId) => <Tag key={modelId} tone={isDefault && modelId === selection?.modelId ? 'success' : 'default'}>{modelId}</Tag>)}
                    </View>
                  ) : null}
                  <View className="flex-row flex-wrap gap-2">
                    {agent === 'deepseek-harness' && !isDefault ? (
                      <Button size="sm" variant="secondary" isDisabled={Boolean(state.busy)} onPress={() => { void accounts.activate(agent, profile.id); }}>
                        <ButtonText>{t('ap.setDefault')}</ButtonText>
                      </Button>
                    ) : null}
                    {!additive && !isCurrent ? (
                      <Button size="sm" isDisabled={Boolean(state.busy)} onPress={() => setConfirm({ action: 'activate', profile })}>
                        <ButtonText>{t('ap.activate')}</ButtonText>
                      </Button>
                    ) : null}
                    <Button size="sm" variant="outline" isDisabled={Boolean(state.busy)} onPress={() => setEditor({ kind: 'edit', profile })}>
                      <ButtonText>{t('ap.edit')}</ButtonText>
                    </Button>
                    <Button size="sm" variant="ghost" isDisabled={Boolean(state.busy)} accessibilityLabel={t('ap.delete')} onPress={() => setConfirm({ action: 'delete', profile })}>
                      <Icon name="trash-outline" size={16} className="text-destructive" />
                    </Button>
                  </View>
                </View>
              );
            })}
          </ListGroup>
        ) : <Notice description={t('ap.noProviders')} />}
        <Button variant="outline" onPress={() => setEditor({ kind: 'new' })}>
          <Icon name="add" size={16} className="text-foreground" />
          <ButtonText>{t('ap.add')}</ButtonText>
        </Button>
      </>
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: name }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          <View className="gap-4">{content()}</View>
        </BackendGate>
      </ScrollView>

      <Dialog
        isOpen={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm ? t(confirm.action === 'activate' ? 'ap.activateConfirmTitle' : 'ap.deleteConfirmTitle', { name: confirm.profile.name }) : ''}
        description={confirm ? confirmBody(confirm) : undefined}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirm(null)}><ButtonText>{t('common.cancel')}</ButtonText></Button>
            <Button
              size="sm"
              variant={confirm?.action === 'delete' ? 'destructive' : 'default'}
              onPress={() => {
                const current = confirm;
                setConfirm(null);
                if (current?.action === 'activate') void accounts.activate(agent, current.profile.id);
                else if (current) void accounts.remove(agent, current.profile.id);
              }}
            >
              <ButtonText>{t(confirm?.action === 'delete' ? 'ap.delete' : 'ap.activate')}</ButtonText>
            </Button>
          </>
        }
      />
    </>
  );
}
