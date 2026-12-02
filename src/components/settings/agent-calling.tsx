import type { AgentScope, ApiKeyStatus, ApiKeySummary, ProviderDescriptor } from '@todex/protocol/v2';
import { providerDisplayName } from '@todex/protocol/v2';
import { useMemo } from 'react';
import { View } from 'react-native';
import { getLocale, useT } from '../../i18n';
import {
  AgentCalling,
  APPROVAL_LABELS,
  listedAgents,
  scopeAllowsAgent,
  scopeModelChoices,
  scopeWithAgent,
  scopeWithAllAgents,
  scopeWithModel,
  scopeWithModelMode,
} from '../../session/agentCalling';
import { links } from '../../session/links';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { ListGroup, ListGroupItem } from '../list-group';
import { notify } from '../notify';
import { Tag, type TagTone } from '../tag';
import { Text } from '../text';
import { useThemeColors } from '../use-theme-colors';
import { SettingsSection } from './section';
import { SelectMenu } from './select-menu';
import { Checkbox } from '@todex/beui/beui/components/checkbox';
import { Switch } from '@todex/beui/beui/components/switch';

const sessions = new Map<string, AgentCalling>();

/**
 * One backend's Agent Calling state, shared by the page and its key form
 * screen (a key created there shows in the page's list on return).
 */
export function useAgentCalling(backendId: string | undefined): AgentCalling | null {
  return useMemo(() => {
    if (!backendId) return null;
    let session = sessions.get(backendId);
    if (!session) {
      session = new AgentCalling(() => links.link(backendId)?.api() ?? null, notify);
      sessions.set(backendId, session);
    }
    return session;
  }, [backendId]);
}

export function formatKeyDate(ms: number | null | undefined): string {
  if (!ms) return '';
  return new Date(ms).toLocaleDateString(getLocale(), { year: 'numeric', month: 'numeric', day: 'numeric' });
}

/**
 * Which agents (and which of their models) agents may call through MCP and
 * API keys may use (the desktop's `AgentScopeSettings`). Every change saves
 * at once. The phone has no active workspace, so models come from the
 * agents' descriptors (the desktop's list without a workspace).
 */
export function AgentScopeSection({ providers, scope, disabled, onChange }: {
  providers: readonly ProviderDescriptor[];
  scope: AgentScope;
  disabled: boolean;
  onChange: (scope: AgentScope) => void;
}) {
  const t = useT();
  const [muted = 'transparent'] = useThemeColors(['muted']);
  const listed = listedAgents(providers, scope);
  const allAgents = scope.agents === null;
  return (
    <SettingsSection title={t('agentCalling.scopeTitle')} hint={t('agentCalling.scopeHint')}>
      <ListGroup>
        <ListGroupItem
          title={t('agentCalling.allAgents')}
          description={t('agentCalling.allAgentsHint')}
          suffix={<Switch accessibilityLabel={t('agentCalling.allAgents')} checked={allAgents} disabled={disabled} onCheckedChange={(on) => onChange(scopeWithAllAgents(scope, listed, on))} />}
        />
        {listed.length ? listed.map((provider) => {
          const allowed = scopeAllowsAgent(scope, provider.id);
          const limited = scope.models[provider.id];
          const canLimit = provider.models.length > 0 || limited !== undefined;
          return (
            <View key={provider.id}>
              <ListGroupItem
                prefix={<ProviderIcon provider={provider.id} color={muted} size={20} />}
                title={provider.displayName}
                description={provider.available ? undefined : provider.unavailableReason || t('agentCalling.agentUnavailable')}
                wrapSuffix
                suffix={(
                  <View className="flex-row items-center gap-2">
                    {allowed && canLimit ? (
                      <SelectMenu
                        label={t('agentCalling.modelsFor', { agent: provider.displayName })}
                        value={limited ? 'some' : 'all'}
                        isDisabled={disabled}
                        options={[{ id: 'all', label: t('agentCalling.modelsAll') }, { id: 'some', label: t('agentCalling.modelsSome') }]}
                        onChange={(mode) => {
                          const next = scopeWithModelMode(scope, provider, mode);
                          if (next) onChange(next);
                        }}
                      />
                    ) : null}
                    <Switch
                      accessibilityLabel={t('agentCalling.allowAgent', { agent: provider.displayName })}
                      checked={allowed}
                      disabled={disabled || allAgents}
                      onCheckedChange={(on) => onChange(scopeWithAgent(scope, listed, provider.id, on))}
                    />
                  </View>
                )}
              />
              {allowed && limited ? (
                <View className="gap-3 px-4 pb-3.5 pl-14">
                  {scopeModelChoices(provider, limited).map((model) => {
                    const checked = limited.includes(model.id);
                    return (
                      <Checkbox
                        key={model.id}
                        label={model.label}
                        checked={checked}
                        // The last allowed model stays: an empty list is not a valid scope.
                        disabled={disabled || (checked && limited.length === 1)}
                        onCheckedChange={(on) => {
                          const next = scopeWithModel(scope, provider.id, model.id, on);
                          if (next) onChange(next);
                        }}
                      />
                    );
                  })}
                </View>
              ) : null}
            </View>
          );
        }) : <ListGroupItem title={t('agentCalling.noAgents')} />}
      </ListGroup>
    </SettingsSection>
  );
}

const STATUS_LABELS = {
  active: 'agentCalling.keyActive',
  expired: 'agentCalling.keyExpired',
  revoked: 'agentCalling.keyRevoked',
} as const satisfies Record<ApiKeyStatus, string>;
const STATUS_TONES: Record<ApiKeyStatus, TagTone> = { active: 'success', expired: 'warning', revoked: 'default' };

/** One key of the list (a row of the desktop's `ApiKeysSection` table): name, prefix, status, scope and dates. */
export function ApiKeyRow({ apiKey, providers, onPress }: {
  apiKey: ApiKeySummary;
  providers: readonly ProviderDescriptor[];
  /** Opens the key's editor; absent for a revoked key. */
  onPress?: () => void;
}) {
  const t = useT();
  const agentName = (id: string) => providers.find((item) => item.id === id)?.displayName || providerDisplayName(id);
  const { scopes } = apiKey;
  const workspaces = scopes.workspaces
    ? scopes.workspaces.length === 1 ? scopes.workspaces[0] : t('agentCalling.keyWorkspacesCountLabel', { count: scopes.workspaces.length })
    : t('agentCalling.keyWorkspacesAll');
  const dates = [
    t('agentCalling.keyCreated', { date: formatKeyDate(apiKey.createdAt) }),
    apiKey.lastUsedAt ? t('agentCalling.keyLastUsed', { date: formatKeyDate(apiKey.lastUsedAt) }) : t('agentCalling.keyNeverUsed'),
    apiKey.revokedAt ? t('agentCalling.keyRevokedAt', { date: formatKeyDate(apiKey.revokedAt) })
      : apiKey.expiresAt ? t('agentCalling.keyExpires', { date: formatKeyDate(apiKey.expiresAt) }) : null,
  ].filter((line) => line !== null).join(' · ');
  return (
    <ListGroupItem
      onPress={onPress}
      accessibilityLabel={onPress ? t('agentCalling.keyEdit', { name: apiKey.name }) : undefined}
      title={(
        <View className="flex-row items-center gap-2">
          <Text numberOfLines={1} className="shrink font-medium">{apiKey.name}</Text>
          <Tag tone={STATUS_TONES[apiKey.status]}>{t(STATUS_LABELS[apiKey.status])}</Tag>
        </View>
      )}
      description={(
        <View className="gap-0.5">
          <Text size="sm" numberOfLines={1} className="font-mono text-muted">{apiKey.prefix}</Text>
          <Text size="sm" numberOfLines={1} className="text-muted">{scopes.agents ? scopes.agents.map(agentName).join(', ') : t('agentCalling.keyAgentsAll')}</Text>
          <Text size="sm" numberOfLines={1} className="text-muted">{workspaces}</Text>
          <Text size="sm" numberOfLines={1} className="text-muted">{t('agentCalling.keyApprovalLabel', { approval: t(APPROVAL_LABELS[apiKey.approval]) })}</Text>
          <Text size="xs" className="text-muted">{dates}</Text>
        </View>
      )}
    />
  );
}
