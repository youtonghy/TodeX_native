import type { AgentBrowserInstall, AgentDesktopSettings, ComputerHostStatus } from '@todex/protocol/agentDesktop';
import {
  SETTINGS_FAST_POLL_MS,
  SETTINGS_POLL_MS,
  browserSummary,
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
