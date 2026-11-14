import type { DesktopComputerState } from '@todex/protocol/conversationRuntime';
import { useEffect, useState } from 'react';
import { AppState, Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { pollFrames } from '../../session/framePoller';
import { links } from '../../session/links';
import { Icon } from '../icon';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { Button, ButtonSpinner, ButtonText } from '../ui/button';
import { Card } from '../ui/card';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { LiveImage, latestShotId, useAgentShot } from './live-image';

/** Polls while the app is in the foreground and the view is open. */
function useForeground(): boolean {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => subscription.remove();
  }, []);
  return active;
}

/**
 * Computer Use above the composer: while the agent controls the backend
 * computer's screen, its live frame (`GET …/agent-desktop/frame`, polled
 * about three times a second while shown), else the latest screenshot; the
 * latest action and Stop. Before the first grant it says the person at the
 * host must allow it. Ported from the desktop's `ComputerLiveView`.
 */
export function ComputerLiveView({ backendId, conversationId, state }: {
  backendId: string;
  conversationId: string;
  state: DesktopComputerState | undefined;
}) {
  const t = useT();
  const notify = useNotify();
  const foreground = useForeground();
  const [collapsed, setCollapsed] = useState(false);
  const [frame, setFrame] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  const active = Boolean(state?.active);
  const awaiting = Boolean(state?.awaitingHost) && !active;
  const actions = state?.actions ?? [];
  const latest = actions[actions.length - 1];
  const device = state?.deviceName || t('computerLive.host');
  const shot = useAgentShot(backendId, conversationId, latestShotId(actions), active && !collapsed && !frame);

  useEffect(() => {
    if (!active || collapsed || !foreground) return;
    const api = links.link(backendId)?.api();
    if (!api) return;
    const stop = pollFrames({
      load: () => api.getComputerFrame(conversationId),
      onFrame: (next) => setFrame(next.dataUrl),
      // 404 until the conversation holds the screen: fall back to the screenshot.
      onError: () => setFrame(null),
    });
    return () => {
      stop();
      // The next session starts from its own first frame.
      setFrame(null);
    };
  }, [active, backendId, collapsed, conversationId, foreground]);

  if (awaiting) {
    return (
      <Card size="sm" className="flex-row items-center gap-2">
        <Spinner size="small" />
        <Text variant="body-2" className="flex-1">{t('computerLive.awaitingHost', { device })}</Text>
      </Card>
    );
  }
  if (!active) return null;

  const stop = async () => {
    const api = links.link(backendId)?.api();
    if (!api) return;
    setStopping(true);
    try {
      await api.revokeAgentDesktop(conversationId, 'screen');
    } catch {
      notify({ status: 'danger', title: t('computerLive.stopFailed') });
    } finally {
      setStopping(false);
    }
  };

  return (
    <Card size="sm" className="gap-2">
      <View className="flex-row items-center gap-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={collapsed ? t('computerLive.expand') : t('computerLive.collapse')}
          accessibilityState={{ expanded: !collapsed }}
          onPress={() => setCollapsed((value) => !value)}
          className="min-w-0 flex-1 flex-row items-center gap-2"
        >
          <Icon name={collapsed ? 'chevron-forward' : 'chevron-down'} size={14} className="text-text-secondary" />
          <View className="min-w-0 flex-1">
            <Text variant="body-2" numberOfLines={1} weight="medium">{t('computerLive.title', { device })}</Text>
            {latest ? <Text variant="caption-1" numberOfLines={1} className="text-text-secondary">{`${latest.summary}${latest.app ? ` · ${latest.app}` : ''}`}</Text> : null}
          </View>
        </Pressable>
        {frame ? <Tag tone="success">{t('computerLive.live')}</Tag> : null}
        <Button size="sm" variant="outline" isDisabled={stopping} onPress={() => { void stop(); }}>
          {stopping ? <ButtonSpinner /> : null}
          <ButtonText>{t('computerLive.stop')}</ButtonText>
        </Button>
      </View>
      {!collapsed ? (
        frame ? <LiveImage uri={frame} label={t('computerLive.frame')} />
          : shot ? <LiveImage uri={shot} label={t('computerLive.screenshot')} />
            : (
              <View className="flex-row items-center gap-2">
                <Spinner size="small" />
                <Text variant="body-2" className="text-text-secondary">{t('computerLive.waiting')}</Text>
              </View>
            )
      ) : null}
    </Card>
  );
}
