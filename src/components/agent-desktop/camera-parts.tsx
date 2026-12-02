import type { AgentCameraCapture, AgentCameraLimits, CameraFrame } from '@todex/protocol/agentDesktop';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { withUniwind } from 'uniwind';
import { useT } from '../../i18n';
import { CAMERA_PREVIEW_INTERVAL_MS, CAMERA_RETRY_MS, clampCapture, formatFps } from '../../session/agentCamera';
import { pollFrames } from '../../session/framePoller';
import { Text } from '../text';
import { useForeground } from './use-foreground';
import { RangeSlider } from '@todex/beui/beui/components/range-slider';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';

const StyledImage = withUniwind(Image);

type CaptureLimits = Pick<AgentCameraLimits, 'fps' | 'sensitivity'>;

/**
 * Polls `load` while it is set and the app is in the foreground (the
 * desktop's `usePolledCameraFrame`): `null` until the first frame and after
 * a failure. Polling keeps the camera on at the backend, so stopping
 * (unmount, `load` null, the background) lets it turn off a few seconds
 * later. `keep` holds the last frame while polling pauses (a folded live
 * view still shows its progress).
 */
export function useCameraFrame(
  load: (() => Promise<CameraFrame>) | null,
  interval: number = CAMERA_PREVIEW_INTERVAL_MS,
  keep = false,
): { frame: CameraFrame | null; failed: boolean } {
  const foreground = useForeground();
  // Each result remembers the loader it came from: another camera's (or a
  // stopped preview's) picture is not shown as this one's.
  const [result, setResult] = useState<{ owner: () => Promise<CameraFrame>; frame: CameraFrame | null; failed: boolean } | null>(null);
  const polling = load !== null && foreground;
  useEffect(() => {
    if (!polling || !load) return;
    return pollFrames({
      load,
      onFrame: (next) => setResult({ owner: load, frame: next, failed: false }),
      onError: () => setResult({ owner: load, frame: null, failed: true }),
      interval,
      errorInterval: CAMERA_RETRY_MS,
    });
  }, [load, polling, interval]);
  const current = result && (keep || (polling && result.owner === load)) ? result : null;
  return { frame: current?.frame ?? null, failed: current?.failed ?? false };
}

/** A camera picture in a 16:9 box, or why there is none (the desktop's `CameraPicture`). */
export function CameraPicture({ frame, failed, label }: { frame: CameraFrame | null; failed: boolean; label: string }) {
  const t = useT();
  return (
    <View className="w-full items-center justify-center overflow-hidden rounded-lg border border-border bg-surface" style={{ aspectRatio: 16 / 9 }}>
      {frame ? (
        <StyledImage source={{ uri: frame.dataUrl }} contentFit="contain" transition={0} className="h-full w-full" accessibilityLabel={label} />
      ) : (
        <Text size="sm" className="px-4 text-center text-muted">{failed ? t('camera.previewFailed') : t('camera.previewWaiting')}</Text>
      )}
    </View>
  );
}

/**
 * Fixed or dynamic capture, and its rate or sensitivity (the desktop's
 * `CameraCaptureControls`). `onChange` hears every step of a drag,
 * `onChangeEnd` the settled value: a mode switch or a released slider.
 */
export function CameraCaptureControls({ capture, limits, disabled = false, onChange, onChangeEnd }: {
  capture: AgentCameraCapture;
  limits: CaptureLimits;
  disabled?: boolean;
  onChange: (capture: AgentCameraCapture) => void;
  onChangeEnd?: (capture: AgentCameraCapture) => void;
}) {
  const t = useT();
  const fixed = capture.mode === 'fixed';
  const set = (patch: Partial<AgentCameraCapture>) => clampCapture({ ...capture, ...patch }, limits);
  return (
    <View className="gap-3">
      <View className="gap-2">
        <View>
          <Text className="font-medium">{t('camera.mode')}</Text>
          <Text size="sm" className="text-muted">{t(fixed ? 'camera.modeFixedHint' : 'camera.modeDynamicHint')}</Text>
        </View>
        <Tabs
          value={capture.mode}
          variant="segment"
          onValueChange={(value) => {
            const mode = value === 'fixed' ? 'fixed' : 'dynamic';
            if (mode === capture.mode || disabled) return;
            const next = set({ mode });
            onChange(next);
            onChangeEnd?.(next);
          }}
        >
          <TabsList>
            <TabsTrigger value="dynamic" className="flex-1" disabled={disabled}>{t('camera.modeDynamic')}</TabsTrigger>
            <TabsTrigger value="fixed" className="flex-1" disabled={disabled}>{t('camera.modeFixed')}</TabsTrigger>
          </TabsList>
        </Tabs>
      </View>
      {fixed ? (
        <View className="gap-1.5">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="font-medium">{t('camera.fps')}</Text>
            <Text size="sm" className="text-muted">{t('camera.fpsValue', { value: formatFps(capture.fps) })}</Text>
          </View>
          <RangeSlider
            accessibilityLabel={t('camera.fps')}
            min={limits.fps.min}
            max={limits.fps.max}
            step={0.1}
            showTicks={false}
            disabled={disabled}
            value={capture.fps}
            formatValueText={(value) => t('camera.fpsValue', { value: formatFps(value) })}
            onValueChange={(value) => onChange(set({ fps: value }))}
            onSlidingComplete={(value) => onChangeEnd?.(set({ fps: value }))}
          />
        </View>
      ) : (
        <View className="gap-1.5">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="font-medium">{t('camera.sensitivity')}</Text>
            <Text size="sm" className="text-muted">{String(Math.round(capture.sensitivity))}</Text>
          </View>
          <RangeSlider
            accessibilityLabel={t('camera.sensitivity')}
            min={limits.sensitivity.min}
            max={limits.sensitivity.max}
            step={1}
            showTicks={false}
            disabled={disabled}
            value={capture.sensitivity}
            onValueChange={(value) => onChange(set({ sensitivity: value }))}
            onSlidingComplete={(value) => onChangeEnd?.(set({ sensitivity: value }))}
          />
          <Text size="sm" className="text-muted">{t('camera.sensitivityHint')}</Text>
        </View>
      )}
    </View>
  );
}
