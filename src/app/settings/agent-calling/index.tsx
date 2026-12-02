import type { AgentCallingSettings } from '@todex/protocol/v2';
import { Stack, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Icon, iconSource } from '../../../components/icon';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import { Notice } from '../../../components/notice';
import { AgentScopeSection, ApiKeyRow, useAgentCalling } from '../../../components/settings/agent-calling';
import { BackendGate, BackendScopeRow, usePanelBackend, type PanelBackend } from '../../../components/settings/backend-scope';
import { SettingsSection } from '../../../components/settings/section';
import { SelectMenu } from '../../../components/settings/select-menu';
import { Spinner } from '../../../components/spinner';
import { Tag } from '../../../components/tag';
import { Text } from '../../../components/text';
import { useT } from '../../../i18n';
import {
  APPROVALS,
  APPROVAL_LABELS,
  CHILD_PERMISSIONS,
  CHILD_PERMISSION_LABELS,
  parsePort,
  type AgentCalling,
} from '../../../session/agentCalling';
import { useStore } from '../../../session/store';
import { Button } from '@todex/beui/beui/components/button';
import { Input } from '@todex/beui/beui/components/input';
import { Switch } from '@todex/beui/beui/components/switch';

/**
 * Settings → Agent Calling on the picked backend (the desktop's
 * `AgentCallingSettings`). One scope (which agents and models may be called)
 * serves two entry points: the `todex_agents` MCP server agents use to call
 * each other, and the external API (`/api/v1`) that API keys reach from a
 * terminal. Every switch and choice saves at once, the port with its button;
 * keys are created and edited on a pushed screen. The desktop's CLI usage
 * guide is not ported.
 */
export default function AgentCallingScreen() {
  const backend = usePanelBackend();
  return <AgentCallingPage key={backend.profile?.id} backend={backend} />;
}

function AgentCallingPage({ backend }: { backend: PanelBackend }) {
  const t = useT();
  const model = useAgentCalling(backend.profile?.id);
  const open = backend.open;
  // Again on every return, so a key made on the form screen and changes made elsewhere show.
  useFocusEffect(useCallback(() => {
    if (open) void model?.load();
  }, [model, open]));

  return (
    <>
      <Stack.Screen options={{ title: t('agentCalling.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4">
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          {model ? <AgentCallingBody model={model} backend={backend} /> : null}
        </BackendGate>
      </ScrollView>
    </>
  );
}

function AgentCallingBody({ model, backend }: { model: AgentCalling; backend: PanelBackend }) {
  const t = useT();
  const { settings, loadError, keys, saving } = useStore(model.state);
  if (settings === null) return <Notice status="warning" description={t('agentCalling.unsupported')} />;
  if (settings === undefined) {
    if (loadError) {
      return (
        <Notice status="danger" description={loadError}>
          <View className="flex-row">
            <Button size="sm" variant="secondary" onPress={() => { void model.load(); }}>{t('settings.retry')}</Button>
          </View>
        </Notice>
      );
    }
    return <View className="min-h-24 items-center justify-center"><Spinner /></View>;
  }
  const providers = backend.status.providers;
  return (
    <>
      <AgentScopeSection
        providers={providers}
        scope={settings.scope}
        disabled={saving}
        onChange={(scope) => { void model.update({ scope }); }}
      />
      <McpSection model={model} settings={settings} saving={saving} />
      <ListenerSection model={model} settings={settings} saving={saving} />

      <SettingsSection
        title={t('agentCalling.keysTitle')}
        hint={t('agentCalling.keysHint')}
        action={<Button size="sm" variant="secondary" startIcon={iconSource('add')} disabled={keys === undefined} onPress={() => router.push('/settings/agent-calling/key')}>{t('agentCalling.keyCreate')}</Button>}
      >
        {keys === undefined ? <View className="min-h-16 items-center justify-center"><Spinner /></View>
          : keys.length ? (
            <ListGroup>
              {keys.map((key) => (
                <ApiKeyRow
                  key={key.id}
                  apiKey={key}
                  providers={providers}
                  onPress={key.status === 'revoked' ? undefined : () => router.push({ pathname: '/settings/agent-calling/key', params: { id: key.id } })}
                />
              ))}
            </ListGroup>
          ) : (
            <ListGroup>
              <ListGroupItem
                prefix={<Icon name="key-outline" size={18} className="text-muted" />}
                title={t('agentCalling.keysEmpty')}
                description={t('agentCalling.keysEmptyHint')}
              />
            </ListGroup>
          )}
      </SettingsSection>
    </>
  );
}

function McpSection({ model, settings, saving }: { model: AgentCalling; settings: AgentCallingSettings; saving: boolean }) {
  const t = useT();
  const { mcp, limits } = settings;
  return (
    <SettingsSection title={t('agentCalling.mcpTitle')} hint={t('agentCalling.mcpHint')}>
      <ListGroup>
        <ListGroupItem
          title={t('agentCalling.mcpEnable')}
          description={t('agentCalling.mcpEnableHint')}
          suffix={(
            <View className="flex-row items-center gap-2">
              <Tag tone={mcp.injected ? 'success' : 'default'}>{t(mcp.injected ? 'agentCalling.mcpActive' : 'agentCalling.mcpInactive')}</Tag>
              <Switch accessibilityLabel={t('agentCalling.mcpEnable')} checked={mcp.enabled} disabled={saving} onCheckedChange={(enabled) => { void model.update({ mcp: { enabled } }); }} />
            </View>
          )}
        />
        {/* Backends that predate the setting omit it; their children inherit the calling turn's mode. */}
        {mcp.childPermission ? (
          <ListGroupItem
            title={t('agentCalling.childPermission')}
            description={t('agentCalling.childPermissionHint')}
            wrapSuffix
            suffix={(
              <SelectMenu
                label={t('agentCalling.childPermission')}
                value={mcp.childPermission}
                isDisabled={saving}
                options={CHILD_PERMISSIONS.map((id) => ({ id, label: t(CHILD_PERMISSION_LABELS[id]) }))}
                onChange={(childPermission) => { void model.update({ mcp: { childPermission } }); }}
              />
            )}
          />
        ) : null}
        <ListGroupItem
          title={t('agentCalling.approval')}
          description={t('agentCalling.mcpApprovalHint')}
          wrapSuffix
          suffix={(
            <SelectMenu
              label={t('agentCalling.approval')}
              value={mcp.approval}
              isDisabled={saving}
              options={APPROVALS.map((id) => ({ id, label: t(APPROVAL_LABELS[id]) }))}
              onChange={(approval) => { void model.update({ mcp: { approval } }); }}
            />
          )}
        />
      </ListGroup>
      {mcp.enabled && !mcp.injected ? <Notice status="warning" description={t('agentCalling.mcpNoAgents')} /> : null}
      <Text size="sm" className="px-1 text-muted">
        {t('agentCalling.limits', { calls: limits.maxConcurrentCalls, wait: limits.defaultWaitSecs, max: limits.maxWaitSecs })}
      </Text>
    </SettingsSection>
  );
}

/** The external API listener: its switch saves at once, the port with its button. */
function ListenerSection({ model, settings, saving }: { model: AgentCalling; settings: AgentCallingSettings; saving: boolean }) {
  const t = useT();
  const listener = settings.apiListener;
  const [port, setPort] = useState(String(listener.port));
  // A saved port resets the field; a refused one keeps what was typed.
  const [savedPort, setSavedPort] = useState(listener.port);
  if (savedPort !== listener.port) {
    setSavedPort(listener.port);
    setPort(String(listener.port));
  }
  const portNumber = parsePort(port);
  const portChanged = portNumber !== undefined && portNumber !== listener.port;
  const savePort = () => {
    if (portChanged) void model.setListener({ port: portNumber });
  };
  return (
    <SettingsSection title={t('agentCalling.cliEntryTitle')} hint={t('agentCalling.cliEntryHint')}>
      <ListGroup>
        <ListGroupItem
          title={t('agentCalling.listenerEnable')}
          description={t('agentCalling.listenerEnableHint')}
          suffix={<Switch accessibilityLabel={t('agentCalling.listenerEnable')} checked={listener.enabled} disabled={saving} onCheckedChange={(enabled) => { void model.setListener({ enabled }); }} />}
        />
        <ListGroupItem
          title={t('agentCalling.listenerPort')}
          description={t('agentCalling.listenerPortHint', { host: listener.host })}
          wrapSuffix
          suffix={(
            <View className="flex-row items-start gap-2">
              <Input
                className="w-28"
                value={port}
                onChangeText={setPort}
                accessibilityLabel={t('agentCalling.listenerPort')}
                keyboardType="number-pad"
                inputMode="numeric"
                returnKeyType="done"
                onSubmitEditing={savePort}
                disabled={saving}
                error={port !== '' && portNumber === undefined}
              />
              {portChanged ? <Button size="sm" variant="secondary" disabled={saving} onPress={savePort}>{t('common.save')}</Button> : null}
            </View>
          )}
        />
        <ListGroupItem
          title={t('agentCalling.listenerStatus')}
          description={listener.listening && listener.baseUrl
            ? <Text selectable size="sm" className="font-mono text-muted">{listener.baseUrl}</Text>
            : undefined}
          suffix={listener.listening && listener.baseUrl ? undefined : <Tag>{t('agentCalling.listenerOff')}</Tag>}
        />
      </ListGroup>
      {listener.pendingRestart ? <Notice status="warning" description={t('agentCalling.listenerPendingRestart')} /> : null}
    </SettingsSection>
  );
}
