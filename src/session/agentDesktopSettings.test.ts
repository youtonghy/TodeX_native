import type { AgentBrowserInstall, AgentCameraStatus, AgentDesktopSettings, ComputerHostStatus } from '@todex/protocol/agentDesktop';
import {
  SETTINGS_FAST_POLL_MS,
  SETTINGS_POLL_MS,
  browserSummary,
  cameraSummary,
  computerSummary,
  profileUsers,
  settingsPollInterval,
  workspaceProfileKey,
} from './agentDesktopSettings';

const chromium: AgentBrowserInstall = { version: '131', installed: false, downloading: false, overridden: false };
const host: ComputerHostStatus = { supported: true, available: true, host: 'studio', platform: 'macos', permissions: { screen: true, accessibility: true } };
const base: AgentDesktopSettings = { enabled: true, computerEnabled: false };

test('the browser chip follows its Chromium install', () => {
  expect(browserSummary(base)).toEqual({ label: 'agentDesktop.statusUpdateBackend', tone: 'warning' });
  const browser = (patch: Partial<AgentBrowserInstall>, available = true) => ({ ...base, browser: { available, host: 'studio', chromium: { ...chromium, ...patch } } });
  expect(browserSummary(browser({}))).toEqual({ label: 'agentDesktop.statusNotInstalled', tone: 'warning' });
  expect(browserSummary(browser({ error: 'offline' }))).toEqual({ label: 'agentDesktop.statusNotInstalled', tone: 'danger' });
  expect(browserSummary(browser({ downloading: true, progress: 0.426 }))).toEqual({ label: 'agentDesktop.statusDownloading', progress: 43, tone: 'default' });
  expect(browserSummary(browser({ installed: true }))).toEqual({ label: 'agentDesktop.statusReady', tone: 'success' });
  expect(browserSummary(browser({ installed: true }, false))).toEqual({ label: 'agentDesktop.statusUnavailable', tone: 'warning' });
});

test('the Computer Use chip follows support, the switch and the host permissions', () => {
  expect(computerSummary(base).label).toBe('agentDesktop.statusUpdateBackend');
  expect(computerSummary({ ...base, computer: { ...host, supported: false } }).label).toBe('agentDesktop.statusUnavailable');
  expect(computerSummary({ ...base, computer: host }).label).toBe('agentDesktop.statusOff');
  expect(computerSummary({ ...base, computerEnabled: true, computer: host })).toEqual({ label: 'agentDesktop.statusOn', tone: 'success' });
  const missing = { ...host, permissions: { screen: true, accessibility: false } };
  expect(computerSummary({ ...base, computerEnabled: true, computer: missing })).toEqual({ label: 'agentDesktop.statusNeedsPermission', tone: 'warning' });
});

const camera: AgentCameraStatus = {
  supported: true,
  host: 'studio',
  platform: 'macos',
  permission: 'granted',
  permissionRequest: false,
  devices: [{ id: 'cam-1', name: 'FaceTime HD', connected: true, allowed: true, inUse: false }],
  capture: { mode: 'dynamic', fps: 1, sensitivity: 50 },
  maxSeconds: 600,
  maxFrames: 600,
  limits: { fps: { min: 0.2, max: 5 }, sensitivity: { min: 1, max: 100 }, maxSeconds: { min: 10, max: 3600 }, maxFrames: { min: 10, max: 2000 } },
};

test('the camera chip follows support, the switch, the host permission and the allowed cameras', () => {
  expect(cameraSummary(base).label).toBe('agentDesktop.statusUpdateBackend');
  expect(cameraSummary({ ...base, camera: { ...camera, supported: false } }).label).toBe('agentDesktop.statusUnavailable');
  expect(cameraSummary({ ...base, camera }).label).toBe('agentDesktop.statusOff');
  expect(cameraSummary({ ...base, cameraEnabled: true, camera })).toEqual({ label: 'agentDesktop.statusOn', tone: 'success' });
  expect(cameraSummary({ ...base, cameraEnabled: true, camera: { ...camera, permission: 'notDetermined' } }).label).toBe('agentDesktop.statusNeedsPermission');
  const unplugged = { ...camera, devices: [{ ...camera.devices[0], connected: false }] };
  expect(cameraSummary({ ...base, cameraEnabled: true, camera: unplugged })).toEqual({ label: 'cameraSettings.statusNoCamera', tone: 'warning' });
  expect(settingsPollInterval({ ...base, camera: { ...camera, permissionRequest: true } })).toBe(SETTINGS_FAST_POLL_MS);
});

test('the pages poll faster while a permission is being granted or a download runs', () => {
  expect(settingsPollInterval(undefined)).toBe(SETTINGS_POLL_MS);
  expect(settingsPollInterval({ ...base, computer: host })).toBe(SETTINGS_POLL_MS);
  expect(settingsPollInterval({ ...base, computer: { ...host, permissionRequest: 'screen' } })).toBe(SETTINGS_FAST_POLL_MS);
  expect(settingsPollInterval({ ...base, browser: { available: true, host: 'studio', chromium: { ...chromium, downloading: true } } })).toBe(SETTINGS_FAST_POLL_MS);
  // Kitesurf downloads in the background once picked.
  const kitesurf = { ...chromium, downloading: true, supported: true, available: true };
  expect(settingsPollInterval({ ...base, browser: { available: true, host: 'studio', chromium, engine: 'kitesurf', engines: { kitesurf } } })).toBe(SETTINGS_FAST_POLL_MS);
  expect(settingsPollInterval({ ...base, browser: { available: true, host: 'studio', chromium, engine: 'kitesurf', engines: { kitesurf: { ...kitesurf, downloading: false } } } })).toBe(SETTINGS_POLL_MS);
});

test('profiles are keyed by workspace id, else path, and name the workspaces they serve', () => {
  expect(workspaceProfileKey({ id: 'ws-1', path: '/src/app' })).toBe('ws-1');
  expect(workspaceProfileKey({ id: '', path: '/src/app' })).toBe('/src/app');
  const workspaces = [{ id: 'ws-1', name: 'App', path: '/src/app' }];
  const profiles = { profiles: [], workspaces: { 'ws-1': 'p1', '/src/old/site/': 'p1', 'ws-2': 'p2' } };
  expect(profileUsers(profiles, 'p1', workspaces)).toEqual(['App', 'site']);
  expect(profileUsers(profiles, 'p3', workspaces)).toEqual([]);
});
