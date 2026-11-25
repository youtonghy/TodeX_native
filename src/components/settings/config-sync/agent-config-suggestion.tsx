import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useT } from '../../../i18n';
import { isPaired, type BackendProfile } from '../../../session/backends';
import { agentConfigSource } from '../../../session/configSync';
import { links } from '../../../session/links';
import { panelBackends } from '../../../session/panelBackend';
import { useStore } from '../../../session/store';
import { useBackends } from '../../../session/useBackends';
import { useLinkStatus } from '../../../session/useLinks';
import { Icon } from '../../icon';
import { ListGroup, ListGroupItem } from '../../list-group';

/**
 * Offers to copy agent config to a paired, connected backend that has no
 * CLI accounts yet (typically a fresh container) from another paired one:
 * the desktop's `AgentConfigSyncSuggestion`.
 */
export function AgentConfigSuggestion({ profile }: { profile: BackendProfile }) {
  const t = useT();
  const link = useLinkStatus(profile.id);
  const statuses = useStore(links.statuses);
  const candidates = panelBackends(useBackends().profiles);
  const source = agentConfigSource(candidates, profile.id, (id) => statuses[id]?.phase === 'open');
  const open = link.phase === 'open';
  const paired = isPaired(profile);
  const hasSource = Boolean(source);
  const key = `${profile.id}:${link.epoch}`;
  const [empty, setEmpty] = useState<{ key: string; value: boolean } | null>(null);
  useEffect(() => {
    if (!open || !paired || !hasSource) return;
    const api = links.link(profile.id)?.api();
    if (!api) return;
    let cancelled = false;
    api.listAgentProviders()
      .then((response) => {
        const count = Object.values(response.agents).reduce((sum, bucket) => sum + (bucket?.providers.length ?? 0), 0);
        if (!cancelled) setEmpty({ key, value: count === 0 });
      })
      .catch(() => {
        // Only a suggestion: without the list, show nothing.
        if (!cancelled) setEmpty({ key, value: false });
      });
    return () => { cancelled = true; };
  }, [hasSource, key, open, paired, profile.id]);
  if (!open || !paired || !source || empty?.key !== key || !empty.value) return null;
  return (
    <ListGroup>
      <ListGroupItem
        prefix={<Icon name="swap-vertical-outline" size={20} className="text-muted" />}
        title={t('configSync.suggestTitle', { name: source.name })}
        description={t('configSync.suggestHint')}
        onPress={() => router.push({ pathname: '/settings/config-sync', params: { source: source.id, target: profile.id, agent: '1' } })}
        suffix={<Icon name="chevron-forward" size={16} className="text-muted" />}
      />
    </ListGroup>
  );
}
