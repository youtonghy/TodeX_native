import type { DesktopBrowserState } from '@todex/protocol/conversationRuntime';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useT } from '../../i18n';
import { agentBrowser } from '../../session';
import { links } from '../../session/links';
import { useStore } from '../../session/store';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { Button, ButtonSpinner, ButtonText } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { LiveImage, latestShotId, useAgentShot } from './live-image';

/**
 * "Browser use": the agent's browser tab on the backend's computer, live
 * while shown (`agentBrowser.watch`, about 15 frames a second at most, the
 * newest only), else the latest screenshot the agent took; the page, the
 * latest action and Stop. Ported from the desktop's `AgentBrowserLiveView`.
 * Mounted only while its tab is the active one, so a hidden pane streams nothing.
 */
export function AgentBrowserPane({ backendId, conversationId, state }: {
  backendId: string;
  conversationId: string;
  state: DesktopBrowserState | undefined;
}) {
  const t = useT();
  const notify = useNotify();
  const [stopping, setStopping] = useState(false);
  const view = useStore(agentBrowser.views, (all) => all[`${backendId}\n${conversationId}`]);
  useEffect(() => agentBrowser.watch(backendId, conversationId), [backendId, conversationId]);

  const actions = state?.actions ?? [];
  const latest = actions[actions.length - 1];
  const frame = view?.frame ?? null;
  const shot = useAgentShot(backendId, conversationId, latestShotId(actions), !frame);
  const page = latest?.title || latest?.url || '';

  const stop = async () => {
    const api = links.link(backendId)?.api();
    if (!api) return;
    setStopping(true);
    try {
      await api.revokeAgentDesktop(conversationId, 'browser');
    } catch {
      notify({ status: 'danger', title: t('agentBrowser.stopFailed') });
    } finally {
      setStopping(false);
    }
  };

  return (
    <View className="flex-1">
      <View className="min-h-11 flex-row items-center gap-2 border-b border-separator-border px-3 py-1.5">
        <View className="min-w-0 flex-1">
          <Text variant="body-2" numberOfLines={1}>{page || t('agentBrowser.title')}</Text>
          {state?.deviceName ? <Text variant="caption-1" numberOfLines={1} className="text-text-secondary">{t('agentBrowser.host', { host: state.deviceName })}</Text> : null}
        </View>
        {frame ? <Tag tone="success">{t('agentBrowser.live')}</Tag> : null}
        {state?.tabOpen ? (
          <Button size="sm" variant="outline" isDisabled={stopping} onPress={() => { void stop(); }}>
            {stopping ? <ButtonSpinner /> : null}
            <ButtonText>{t('agentBrowser.stop')}</ButtonText>
          </Button>
        ) : null}
      </View>
      <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3">
        {frame ? (
          <LiveImage uri={frame.uri} width={frame.width} height={frame.height} label={t('agentBrowser.frame')} />
        ) : shot ? (
          <LiveImage uri={shot} label={t('agentBrowser.screenshot')} />
        ) : view?.closed || !state?.tabOpen ? (
          <Text variant="body-2" className="text-text-secondary">{t('agentBrowser.closed')}</Text>
        ) : (
          <View className="flex-row items-center gap-2">
            <Spinner size="small" />
            <Text variant="body-2" className="text-text-secondary">{t('agentBrowser.waiting')}</Text>
          </View>
        )}
        {latest ? (
          <Text variant="caption-1" className={latest.ok ? 'text-text-secondary' : 'text-destructive'} selectable>
            {[latest.summary, latest.error?.message].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
        {latest?.url && latest.url !== page ? <Text variant="caption-1" className="font-mono text-text-secondary" selectable>{latest.url}</Text> : null}
      </ScrollView>
    </View>
  );
}
