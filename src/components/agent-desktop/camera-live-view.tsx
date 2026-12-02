import type { CameraFrame } from '@todex/protocol/agentDesktop';
import type { DesktopCameraState } from '@todex/protocol/conversationRuntime';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useT } from '../../i18n';
import { CAMERA_LIVE_INTERVAL_MS, formatElapsed, formatFps } from '../../session/agentCamera';
import { links } from '../../session/links';
import { Icon } from '../icon';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { CameraPicture, useCameraFrame } from './camera-parts';
import { Button } from '@todex/beui/beui/components/button';
import { Card } from '../card';
import { Text } from '../text';

/** The conversation's camera frame through the backend's link; fails while the link is not open. */
export function cameraFrame(backendId: string, conversationId: string, deviceId?: string): Promise<CameraFrame> {
  const api = links.link(backendId)?.api();
  if (!api) return Promise.reject(new Error('offline'));
  return api.getCameraFrame(conversationId, deviceId);
}

/**
 * While the conversation's agent records a camera on the backend's
 * computer: what it sees (`GET …/agent-desktop/camera`, about once a second
 * while expanded and in the foreground; polling keeps the camera on), how
 * far the session got, and Stop, which revokes the conversation's camera
 * (`DELETE …/agent-desktop?capability=camera`). Ported from the desktop's
 * `CameraLiveView`: `card` sits above the composer while recording,
 * foldable; `pane` fills the workbench's camera tab and, once the recording
 * ended, says how it ended.
 */
export function CameraLiveView({ backendId, conversationId, state, variant }: {
  backendId: string;
  conversationId: string;
  state: DesktopCameraState | undefined;
  variant: 'card' | 'pane';
}) {
  const t = useT();
  const notify = useNotify();
  const [collapsed, setCollapsed] = useState(false);
  const [stopping, setStopping] = useState(false);
  const active = Boolean(state?.active);
  const sessionId = state?.sessionId ?? '';
  const expanded = variant === 'pane' || !collapsed;
  // A new session gets a new loader, so its first frame is its own.
  const load = useMemo(
    () => (active && expanded && sessionId ? () => cameraFrame(backendId, conversationId) : null),
    [active, expanded, backendId, conversationId, sessionId],
  );
  const { frame: polled, failed } = useCameraFrame(load, CAMERA_LIVE_INTERVAL_MS, true);
  // A frame kept from an earlier session (folded, then a new one started) does not count.
  const frame = polled && (!polled.session || polled.session.sessionId === sessionId) ? polled : null;

  const stop = useCallback(async () => {
    const client = links.link(backendId)?.api();
    if (!client) return;
    setStopping(true);
    try {
      await client.revokeAgentDesktop(conversationId, 'camera');
    } catch (error) {
      notify({ status: 'danger', title: error instanceof Error ? error.message : t('cameraLive.stopFailed') });
    } finally {
      setStopping(false);
    }
  }, [backendId, conversationId, notify, t]);

  const name = frame?.session?.deviceName ?? state?.deviceName ?? t('camera.device');
  const progress = frame?.session?.progress;
  const capture = frame?.session?.capture ?? state?.capture;
  const subtitle = progress
    ? `${t('cameraLive.progress', { frames: progress.frames, elapsed: formatElapsed(progress.elapsedMs) })}${capture?.mode === 'dynamic' ? ` · ${t('cameraLive.change', { kbps: formatFps(progress.changeKbps), rate: formatFps(progress.rateFps) })}` : ''}`
    : t('cameraLive.starting');
  const stopButton = active ? (
    <Button size="sm" variant="outline" disabled={stopping} loading={stopping} onPress={() => { void stop(); }}>{t('computerLive.stop')}</Button>
  ) : null;
  const liveTag = active && frame ? <Tag tone="warning">{t('computerLive.live')}</Tag> : null;
  const picture = <CameraPicture frame={frame} failed={failed} label={t('camera.previewAlt', { name })} />;

  if (variant === 'pane') {
    const ended = state?.lastEnded;
    return (
      <View className="flex-1">
        <View className="min-h-11 flex-row items-center gap-2 border-b border-border px-3 py-1.5">
          <Icon name="camera-outline" size={16} className={active ? 'text-warning' : 'text-muted'} />
          <View className="min-w-0 flex-1">
            <Text size="sm" numberOfLines={1}>{active ? t('cameraLive.title', { name }) : t('cameraSettings.title')}</Text>
            {active ? <Text size="xs" numberOfLines={1} className="text-muted">{subtitle}</Text> : null}
          </View>
          {liveTag}
          {stopButton}
        </View>
        <ScrollView className="flex-1" contentContainerClassName="gap-2 p-3">
          {active ? picture : ended ? (
            <Text size="sm" className="text-muted">
              {t('cameraLive.ended', { frames: ended.frames, elapsed: formatElapsed(ended.durationMs) })}
            </Text>
          ) : null}
        </ScrollView>
      </View>
    );
  }

  if (!active) return null;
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
          <Icon name={collapsed ? 'chevron-forward' : 'chevron-down'} size={14} className="text-muted" />
          <Icon name="camera-outline" size={16} className="text-warning" />
          <View className="min-w-0 flex-1">
            <Text size="sm" numberOfLines={1} className="font-medium">{t('cameraLive.title', { name })}</Text>
            <Text size="xs" numberOfLines={1} className="text-muted">{subtitle}</Text>
          </View>
        </Pressable>
        {liveTag}
        {stopButton}
      </View>
      {!collapsed ? picture : null}
    </Card>
  );
}
