import {
  MANAGED_PROVIDER_AGENTS,
  providerDisplayName,
  type AgentProviderProfile,
  type AgentProviderTransfer,
  type ManagedProviderAgent,
} from '@todex/protocol/v2';
import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Dialog } from '../../../components/dialog';
import { Field } from '../../../components/field';
import { Icon, iconSource } from '../../../components/icon';
import { ListGroup } from '../../../components/list-group';
import { Notice } from '../../../components/notice';
import { useNotify } from '../../../components/notify';
import { BackendGate, BackendScopeRow, usePanelBackend } from '../../../components/settings/backend-scope';
import { ProviderEditor } from '../../../components/settings/provider-editor';
import { Tag } from '../../../components/tag';
import { useT } from '../../../i18n';
import { pickTextFile, shareText } from '../../../platform/text-file';
import { refreshAfterAgentProviderChange } from '../../../session';
import {
  AgentProviderAccounts,
  adoptSource,
  asRecord,
  isAdditiveAgent,
  parseProviderTransfer,
  providerBaseUrl,
  providerModelIds,
  transferFileName,
  transferJson,
} from '../../../session/agentProviders';
import { useStore } from '../../../session/store';
import { Button } from '@todex/beui/beui/components/button';
import { Spinner } from '../../../components/spinner';
import { Text } from '../../../components/text';
import { TextArea } from '../../../components/text-area';

type Editor = { kind: 'new' } | { kind: 'edit'; profile: AgentProviderProfile } | { kind: 'adopt'; nodeId: string } | { kind: 'import' } | null;
type Confirm =
  | { action: 'activate' | 'delete'; profile: AgentProviderProfile }
  | { action: 'export' }
  | { action: 'import'; transfer: AgentProviderTransfer }
  | null;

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
  const backendId = backend.profile?.id;
  useEffect(() => () => {
    accounts.dispose();
    if (backendId && agent && accounts.consumeChanged(agent)) {
      void refreshAfterAgentProviderChange(backendId, agent, notify);
    }
  }, [accounts, backendId, agent, notify]);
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
  const unmanaged = live?.kind === 'additive' ? live.unmanagedProviders : [];
  const unmanagedNodes = live?.kind === 'additive' ? live.providers : {};
  const busy = Boolean(state.busy);

  const confirmTitle = (current: NonNullable<Confirm>): string => {
    switch (current.action) {
      case 'activate': return t('ap.activateConfirmTitle', { name: current.profile.name });
      case 'delete': return t('ap.deleteConfirmTitle', { name: current.profile.name });
      case 'export': return t('ap.exportConfirmTitle', { agent: name });
      case 'import': return t('ap.importConfirmTitle', { count: current.transfer.providers.length, agent: name });
    }
  };

  /** What confirming does to the agent's config (or, exporting, where its keys go). */
  const confirmBody = (current: NonNullable<Confirm>): string => {
    switch (current.action) {
      case 'activate': return agent === 'claude-code' ? t('ap.activateConfirmClaude') : t('ap.activateConfirmOther', { agent: name });
      case 'export': return t('ap.exportConfirmBody');
      case 'import': return t('ap.importConfirmBody');
      case 'delete':
        if (isAdditiveAgent(agent)) return t('ap.deleteConfirmAdditive', { agent: name });
        return agent === 'claude-code' && bucket?.currentProviderId === current.profile.id ? t('ap.deleteConfirmCurrentClaude') : t('ap.deleteConfirmProfileOnly');
    }
  };

  /// The export carries every secret in clear so another backend can use it;
  /// it goes to the share sheet only after the user confirmed that.
  const exportProviders = async () => {
    const transfer = await accounts.exportProviders(agent);
    if (!transfer) return;
    try {
      if (await shareText(transferJson(transfer), transferFileName(agent, new Date()))) notify({ status: 'success', title: t('ap.exported') });
    } catch (error) {
      notify({ status: 'danger', title: error instanceof Error ? error.message : t('ap.failed') });
    }
  };

  const runConfirmed = (current: NonNullable<Confirm>) => {
    switch (current.action) {
      case 'activate': void accounts.activate(agent, current.profile.id); break;
      case 'delete': void accounts.remove(agent, current.profile.id); break;
      case 'export': void exportProviders(); break;
      case 'import':
        void accounts.importProviders(agent, current.transfer).then((imported) => { if (imported) setEditor(null); });
        break;
    }
  };

  const content = () => {
    if (state.loading) return <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={t('cli.reading')} /></View>;
    if (state.error) {
      return (
        <Notice status="danger" title={t('ap.readFailed')} description={state.error}>
          <View className="flex-row">
            <Button size="sm" variant="secondary" onPress={() => { void accounts.refresh(); }}>{t('cliSettings.retry')}</Button>
          </View>
        </Notice>
      );
    }
    if (!bucket) return <Text size="sm" className="text-muted">{t('ap.unsupported')}</Text>;
    if (editor?.kind === 'import') {
      return <ImportPanel agent={agent} busy={busy} onCancel={() => setEditor(null)} onImport={(transfer) => setConfirm({ action: 'import', transfer })} />;
    }
    if (editor) {
      const adopting = editor.kind === 'adopt';
      return (
        <ProviderEditor
          key={editor.kind === 'edit' ? editor.profile.id : adopting ? `adopt:${editor.nodeId}` : 'new'}
          agent={agent}
          kind={editor.kind}
          source={editor.kind === 'edit' ? editor.profile : adopting ? adoptSource(editor.nodeId, unmanagedNodes[editor.nodeId]) : undefined}
          initialId={editor.kind === 'edit' ? editor.profile.id : adopting ? editor.nodeId : undefined}
          busy={busy}
          fetchModels={(id, settingsConfig) => accounts.previewModels(agent, id, settingsConfig)}
          onCancel={() => setEditor(null)}
          onSave={(id, input) => { void accounts.save(agent, id, input, adopting).then((saved) => { if (saved) setEditor(null); }); }}
        />
      );
    }
    return (
      <>
        <View className="flex-row items-start gap-2">
          <Text size="sm" className="flex-1 text-muted">{t(isAdditiveAgent(agent) ? 'ap.globalNoteAdditive' : 'ap.globalNote')}</Text>
          <Button size="icon" variant="ghost" accessibilityLabel={t('ap.refresh')} disabled={state.loading} onPress={() => { void accounts.refresh(); }} icon={iconSource('refresh')} />
        </View>
        {liveMismatch ? (
          <Notice status="warning" description={t('ap.liveMismatch')}>
            <View className="flex-row">
              <Button size="sm" variant="secondary" disabled={busy} onPress={() => { void accounts.importLive(agent); }}>{t('ap.importLive')}</Button>
            </View>
          </Notice>
        ) : null}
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
                      <Text size="sm" numberOfLines={1} className="text-muted">{providerBaseUrl(agent, profile.settingsConfig) || profile.id}</Text>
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
                      <Button size="sm" variant="secondary" disabled={Boolean(state.busy)} onPress={() => { void accounts.activate(agent, profile.id); }}>{t('ap.setDefault')}</Button>
                    ) : null}
                    {!additive && !isCurrent ? (
                      <Button size="sm" disabled={Boolean(state.busy)} onPress={() => setConfirm({ action: 'activate', profile })}>{t('ap.activate')}</Button>
                    ) : null}
                    <Button size="sm" variant="outline" disabled={Boolean(state.busy)} onPress={() => setEditor({ kind: 'edit', profile })}>{t('ap.edit')}</Button>
                    <Button size="icon" variant="ghost" disabled={Boolean(state.busy)} accessibilityLabel={t('ap.delete')} onPress={() => setConfirm({ action: 'delete', profile })} icon={<Icon name="trash-outline" size={16} className="text-destructive" />} />
                  </View>
                </View>
              );
            })}
          </ListGroup>
        ) : null}
        {unmanaged.length ? (
          <ListGroup>
            {unmanaged.map((nodeId) => {
              const node = asRecord(unmanagedNodes[nodeId]);
              const baseUrl = providerBaseUrl(agent, node);
              const isDefault = selection?.providerId === nodeId;
              return (
                <View key={nodeId} className="gap-2 px-4 py-3">
                  <View className="flex-row items-center gap-2">
                    <View className="min-w-0 flex-1 gap-0.5">
                      <View className="flex-row flex-wrap items-center gap-1.5">
                        <Text numberOfLines={1} className="font-medium">{nodeId}</Text>
                        <Tag>{t('ap.unmanaged')}</Tag>
                        {isDefault ? <Tag tone="success">{t('ap.default')}</Tag> : null}
                      </View>
                      {baseUrl ? <Text size="sm" numberOfLines={1} className="text-muted">{baseUrl}</Text> : null}
                    </View>
                    <Button size="sm" variant="secondary" disabled={busy} onPress={() => setEditor({ kind: 'adopt', nodeId })}>{t('ap.adopt')}</Button>
                  </View>
                  {providerModelIds(agent, node).length ? (
                    <View className="flex-row flex-wrap gap-1">
                      {providerModelIds(agent, node).map((modelId) => <Tag key={modelId} tone={isDefault && modelId === selection?.modelId ? 'success' : 'default'}>{modelId}</Tag>)}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </ListGroup>
        ) : null}
        {!bucket.providers.length && !unmanaged.length ? <Notice description={t('ap.noProviders')} /> : null}
        <View className="flex-row flex-wrap gap-2">
          <Button variant="outline" onPress={() => setEditor({ kind: 'new' })} startIcon={iconSource('add')}>{t('ap.add')}</Button>
          <Button variant="outline" disabled={busy || !bucket.providers.length} onPress={() => setConfirm({ action: 'export' })} startIcon={iconSource('share-outline')}>{t('ap.export')}</Button>
          <Button variant="outline" disabled={busy} onPress={() => setEditor({ kind: 'import' })} startIcon={iconSource('download-outline')}>{t('ap.import')}</Button>
        </View>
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
        title={confirm ? confirmTitle(confirm) : ''}
        description={confirm ? confirmBody(confirm) : undefined}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirm(null)}>{t('common.cancel')}</Button>
            <Button size="sm" variant={confirm?.action === 'delete' ? 'destructive' : 'primary'} onPress={() => {
                const current = confirm;
                setConfirm(null);
                if (current) runConfirmed(current);
              }}>{t(confirm?.action === 'delete' ? 'ap.delete' : confirm?.action === 'export' ? 'ap.export' : confirm?.action === 'import' ? 'ap.import' : 'ap.activate')}</Button>
          </>
        }
      />
    </>
  );
}

/**
 * Takes an export file in, pasted or picked (the desktop picks a file):
 * checked here for the format and the agent, written after a confirmation.
 * A picked file's content is not shown, since it holds keys in clear.
 */
function ImportPanel({ agent, busy, onCancel, onImport }: {
  agent: ManagedProviderAgent;
  busy: boolean;
  onCancel: () => void;
  onImport: (transfer: AgentProviderTransfer) => void;
}) {
  const t = useT();
  const [text, setText] = useState('');
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [error, setError] = useState('');

  const pick = async () => {
    try {
      const picked = await pickTextFile();
      if (!picked) return;
      setFile(picked);
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('ap.importInvalid'));
    }
  };

  const submit = () => {
    const parsed = parseProviderTransfer(file ? file.text : text, agent);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setError('');
    onImport(parsed.transfer);
  };

  return (
    <View className="gap-4">
      <Text className="font-semibold">{t('ap.import')}</Text>
      <Text size="sm" className="text-muted">{t('ap.importHint')}</Text>
      {file ? (
        <Notice description={file.name}>
          <View className="flex-row">
            <Button size="sm" variant="secondary" onPress={() => setFile(null)}>{t('ap.importPaste')}</Button>
          </View>
        </Notice>
      ) : (
        <Field label={t('ap.importJson')}>
          <TextArea className="h-48" value={text} onChangeText={setText} accessibilityLabel={t('ap.importJson')} autoCapitalize="none" autoCorrect={false} spellCheck={false} inputClassName="font-mono text-xs" />
        </Field>
      )}
      <Button size="sm" variant="secondary" className="self-start" onPress={() => { void pick(); }} startIcon={iconSource('document-outline')}>{t('ap.importChooseFile')}</Button>
      {error ? <Notice status="danger" description={error} /> : null}
      <View className="flex-row gap-2">
        <Button disabled={busy || (!file && !text.trim())} onPress={submit}>{t('ap.import')}</Button>
        <Button variant="secondary" onPress={onCancel}>{t('ap.cancel')}</Button>
      </View>
    </View>
  );
}
