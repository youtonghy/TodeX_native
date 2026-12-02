import type { AgentCameraCapture, DesktopCameraChoice, DesktopCameraDetails } from '@todex/protocol/agentDesktop';
import type { PendingRequest } from '@todex/protocol/todex';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { cameraFrame } from '../agent-desktop/camera-live-view';
import { CameraCaptureControls, CameraPicture, useCameraFrame } from '../agent-desktop/camera-parts';
import { SelectMenu } from '../settings/select-menu';
import { Text } from '../text';
import { PermissionButtons, type PermissionSelect } from './permission-answer';

/**
 * The answer of a `camera_start` card (the desktop's `CameraRequestCard`): a
 * live preview of the chosen camera on the backend's computer (turning it
 * on is what the preview costs; it polls only while the card is shown and
 * the app is in the foreground), the camera, and how frames are captured.
 * Allowing sends those choices with the answer (`DesktopCameraChoice`).
 */
export function CameraRequestAnswer({ backendId, conversationId, request, details, onSelect, busy }: {
  backendId: string;
  conversationId: string;
  request: PendingRequest;
  details: DesktopCameraDetails;
  onSelect: PermissionSelect;
  busy: boolean;
}) {
  const t = useT();
  const [deviceId, setDeviceId] = useState(details.deviceId);
  const [capture, setCapture] = useState<AgentCameraCapture>(details.capture);
  const load = useMemo(() => () => cameraFrame(backendId, conversationId, deviceId), [backendId, conversationId, deviceId]);
  const { frame, failed } = useCameraFrame(load);
  const device = details.devices.find((item) => item.id === deviceId) ?? details.devices[0];
  const choice: DesktopCameraChoice = { deviceId, capture };
  return (
    <View className="gap-3">
      <CameraPicture frame={frame} failed={failed} label={t('camera.previewAlt', { name: device?.name ?? deviceId })} />
      {details.devices.length > 1 ? (
        <View className="flex-row items-center justify-between gap-2">
          <Text className="font-medium">{t('camera.device')}</Text>
          <SelectMenu
            label={t('camera.device')}
            value={deviceId}
            options={details.devices.map((item) => ({ id: item.id, label: item.name }))}
            isDisabled={busy}
            onChange={setDeviceId}
          />
        </View>
      ) : null}
      <CameraCaptureControls capture={capture} limits={details.limits} disabled={busy} onChange={setCapture} />
      <PermissionButtons request={request} onSelect={onSelect} busy={busy} allowData={choice} />
    </View>
  );
}
