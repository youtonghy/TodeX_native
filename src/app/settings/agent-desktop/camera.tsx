import type { AgentCameraCapture, AgentCameraSettingsUpdate, CameraFrame } from '@todex/protocol/agentDesktop';
import type { V2ApiClient } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { CameraCaptureControls, CameraPicture, useCameraFrame } from '../../../components/agent-desktop/camera-parts';
import { Icon, iconSource } from '../../../components/icon';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import { Notice } from '../../../components/notice';
import {
  LiveViewPlacementRow,
  RowHint,
  SettingsStatus,
  useAgentDesktopSettings,
  useLeaveWhenOff,
} from '../../../components/settings/agent-desktop-parts';
import { BackendGate, usePanelBackend, type PanelBackend } from '../../../components/settings/backend-scope';
import { SettingsSection } from '../../../components/settings/section';
import { SelectMenu } from '../../../components/settings/select-menu';
import { Tag } from '../../../components/tag';
import { useT } from '../../../i18n';
import { CAMERA_MAX_FRAMES, CAMERA_MAX_MINUTES, choicesWith, sessionMinutes } from '../../../session/agentCamera';
import { Button } from '@todex/beui/beui/components/button';
import { Switch } from '@todex/beui/beui/components/switch';

/**
 * The agent camera's page for the picked backend (the desktop's
 * `CameraSettings`): the cameras are the backend computer's, so the switch,
 * the allowed cameras, the host's camera permission and the capture
 * defaults all live there; where the live view shows is this device's. The
 * permission prompt opens on the host, not here.
 */
export default function CameraSettingsScreen() {
  const backend = usePanelBackend();
  return <CameraSettings key={backend.profile?.id} backend={backend} />;
}

function CameraSettings({ backend }: { backend: PanelBackend }) {
  const t = useT();
  const state = useAgentDesktopSettings(backend);
  const { settings, saving, save } = state;
  useLeaveWhenOff(settings);
  const status = settings?.camera;
  // Slider drags show at once; the backend hears the released value. A
  // draft counts only while the saved capture it started from is current.
  const saved = status ? `${status.capture.mode}:${status.capture.fps}:${status.capture.sensitivity}` : '';
  const [draft, setDraft] = useState<{ saved: string; capture: AgentCameraCapture } | null>(null);
  const capture = draft && draft.saved === saved ? draft.capture : status?.capture;
  const [previewing, setPreviewing] = useState<string | null>(null);
  const update = (patch: AgentCameraSettingsUpdate) => { void save((api) => api.setAgentCameraSettings(patch)); };

  const enabled = settings?.cameraEnabled === true;
  const allowedIds = status ? status.devices.filter((device) => device.allowed).map((device) => device.id) : [];
  const granted = status?.permission === 'granted';
  const minutes = status ? sessionMinutes(status.maxSeconds) : 0;

  return (
    <>
      <Stack.Screen options={{ title: t('cameraSettings.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4">
        <BackendGate backend={backend}>
          <SettingsStatus state={state} />
          {settings && !status ? <Notice status="warning" description={t('cameraSettings.legacyBackend')} /> : null}
          {settings && status ? (
            <>
              <ListGroup>
                <ListGroupItem
                  prefix={<Icon name="camera-outline" size={20} className="text-muted" />}
                  title={t('cameraSettings.enable', { host: status.host })}
                  description={<RowHint>{t('cameraSettings.enableHint')}</RowHint>}
                  suffix={(
                    <Switch
                      accessibilityLabel={t('cameraSettings.enable', { host: status.host })}
                      checked={enabled}
                      disabled={saving || !status.supported}
                      onCheckedChange={() => update({ enabled: !enabled })}
                    />
                  )}
                />
                {status.reason ? <ListGroupItem title={<RowHint>{status.reason}</RowHint>} /> : null}
              </ListGroup>

              {status.supported ? (
                <ListGroup>
                  <LiveViewPlacementRow tool="camera" />
                </ListGroup>
              ) : null}

              {status.supported ? (
                <ListGroup>
                  <ListGroupItem
                    prefix={<Icon name="shield-checkmark-outline" size={20} className="text-muted" />}
                    title={t('cameraSettings.permission')}
                    description={<RowHint>{t('cameraSettings.permissionHint', { host: status.host })}</RowHint>}
                    suffix={granted ? (
                      <Tag tone="success">{t('computerSettings.granted')}</Tag>
                    ) : status.permission === 'notDetermined' ? (
                      <View className="items-end gap-1.5">
                        {status.permissionRequest
                          ? <Tag>{t('computerSettings.waiting')}</Tag>
                          : <Tag tone="warning">{t('computerSettings.notGranted')}</Tag>}
                        <Button size="sm" variant="secondary" disabled={saving || status.permissionRequest} onPress={() => { void save((api) => api.requestCameraPermission()); }}>
                          {t('computerSettings.grant')}
                        </Button>
                      </View>
                    ) : (
                      <Tag tone="danger">{t('computerSettings.notGranted')}</Tag>
                    )}
                  />
                  <ListGroupItem
                    title={status.permission === 'denied' || status.permission === 'restricted'
                      ? <RowHint tone="danger">{t('cameraSettings.permissionDenied', { host: status.host })}</RowHint>
                      : <RowHint>{t('cameraSettings.permissionAgain')}</RowHint>}
                  />
                </ListGroup>
              ) : null}

              {status.supported ? (
                <SettingsSection title={t('cameraSettings.cameras')} hint={t('cameraSettings.camerasHint')}>
                  <ListGroup>
                    {status.devices.length === 0 ? <ListGroupItem title={<RowHint>{t('cameraSettings.none', { host: status.host })}</RowHint>} /> : null}
                    {status.devices.map((device) => (
                      <View key={device.id}>
                        <ListGroupItem
                          title={device.name}
                          description={device.inUse || !device.connected || (device.allowed && status.defaultDevice === device.id) ? (
                            <View className="flex-row flex-wrap gap-1.5 pt-1">
                              {device.inUse ? <Tag tone="warning">{t('cameraSettings.inUse')}</Tag> : null}
                              {!device.connected ? <Tag>{t('cameraSettings.unplugged')}</Tag> : null}
                              {device.allowed && status.defaultDevice === device.id ? <Tag>{t('cameraSettings.default')}</Tag> : null}
                            </View>
                          ) : undefined}
                          suffix={(
                            <View className="flex-row items-center gap-2">
                              {device.connected && granted ? (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  accessibilityLabel={t(previewing === device.id ? 'cameraSettings.hidePreview' : 'cameraSettings.preview')}
                                  onPress={() => setPreviewing((current) => (current === device.id ? null : device.id))}
                                  icon={iconSource(previewing === device.id ? 'eye-off-outline' : 'eye-outline')}
                                />
                              ) : null}
                              <Switch
                                accessibilityLabel={t('cameraSettings.allow', { name: device.name })}
                                checked={device.allowed}
                                disabled={saving}
                                onCheckedChange={() => update({
                                  allowed: device.allowed ? allowedIds.filter((id) => id !== device.id) : [...allowedIds, device.id],
                                })}
                              />
                            </View>
                          )}
                        />
                        {previewing === device.id ? <SettingsPreview backend={backend} deviceId={device.id} name={device.name} /> : null}
                      </View>
                    ))}
                  </ListGroup>
                </SettingsSection>
              ) : null}

              {status.supported && allowedIds.length > 0 ? (
                <SettingsSection title={t('cameraSettings.capture')} hint={t('cameraSettings.captureHint')}>
                  <ListGroup>
                    {allowedIds.length > 1 ? (
                      <ListGroupItem
                        title={t('cameraSettings.defaultCamera')}
                        description={<RowHint>{t('cameraSettings.defaultCameraHint')}</RowHint>}
                        wrapSuffix
                        suffix={(
                          <SelectMenu
                            label={t('cameraSettings.defaultCamera')}
                            value={status.defaultDevice ?? allowedIds[0] ?? ''}
                            isDisabled={saving}
                            options={status.devices.filter((device) => device.allowed).map((device) => ({ id: device.id, label: device.name }))}
                            onChange={(id) => { if (id !== status.defaultDevice) update({ defaultDevice: id }); }}
                          />
                        )}
                      />
                    ) : null}
                    <View className="px-4 py-3">
                      <CameraCaptureControls
                        capture={capture ?? status.capture}
                        limits={status.limits}
                        disabled={saving}
                        onChange={(next) => setDraft({ saved, capture: next })}
                        onChangeEnd={(next) => update({ capture: next })}
                      />
                    </View>
                    <ListGroupItem
                      title={t('cameraSettings.maxSeconds')}
                      description={<RowHint>{t('cameraSettings.maxSecondsHint')}</RowHint>}
                      wrapSuffix
                      suffix={(
                        <SelectMenu
                          label={t('cameraSettings.maxSeconds')}
                          value={String(minutes)}
                          isDisabled={saving}
                          options={choicesWith(CAMERA_MAX_MINUTES, minutes).map((value) => ({ id: String(value), label: t('cameraSettings.minutes', { count: value }) }))}
                          onChange={(value) => {
                            const next = Number(value) * 60;
                            if (next && next !== status.maxSeconds) update({ maxSeconds: next });
                          }}
                        />
                      )}
                    />
                    <ListGroupItem
                      title={t('cameraSettings.maxFrames')}
                      description={<RowHint>{t('cameraSettings.maxFramesHint')}</RowHint>}
                      wrapSuffix
                      suffix={(
                        <SelectMenu
                          label={t('cameraSettings.maxFrames')}
                          value={String(status.maxFrames)}
                          isDisabled={saving}
                          options={choicesWith(CAMERA_MAX_FRAMES, status.maxFrames).map((value) => ({ id: String(value), label: t('cameraSettings.frames', { count: value }) }))}
                          onChange={(value) => {
                            const next = Number(value);
                            if (next && next !== status.maxFrames) update({ maxFrames: next });
                          }}
                        />
                      )}
                    />
                  </ListGroup>
                </SettingsSection>
              ) : null}
            </>
          ) : null}
        </BackendGate>
      </ScrollView>
    </>
  );
}

function cameraPreview(api: () => V2ApiClient | null, deviceId: string): Promise<CameraFrame> {
  const client = api();
  if (!client) return Promise.reject(new Error('offline'));
  return client.getCameraPreview(deviceId);
}

/** A camera's picture while its preview is open; closing it lets the camera turn off. */
function SettingsPreview({ backend, deviceId, name }: { backend: PanelBackend; deviceId: string; name: string }) {
  const t = useT();
  const { api } = backend;
  const load = useMemo(() => () => cameraPreview(api, deviceId), [api, deviceId]);
  const { frame, failed } = useCameraFrame(load);
  return (
    <View className="px-4 pb-3">
      <CameraPicture frame={frame} failed={failed} label={t('camera.previewAlt', { name })} />
    </View>
  );
}
