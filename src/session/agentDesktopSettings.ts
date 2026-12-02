import type { AgentBrowserProfiles, AgentDesktopSettings } from '@todex/protocol/agentDesktop';

/**
 * The agent desktop tools' settings pages (the desktop's
 * `AgentDesktopSettings`, `AgentBrowserSettings`, `ComputerUseSettings` and
 * `CameraSettings`):
 * what they derive from the backend's `GET /v2/agent-desktop` and
 * `GET /v2/agent-browser/profiles`, kept here so Jest can check it.
 */

export type SummaryTone = 'default' | 'success' | 'warning' | 'danger';

export type ToolSummary =
  | { label: 'agentDesktop.statusDownloading'; progress: number; tone: SummaryTone }
  | {
    label:
      | 'agentDesktop.statusReady'
      | 'agentDesktop.statusNotInstalled'
      | 'agentDesktop.statusUnavailable'
      | 'agentDesktop.statusUpdateBackend'
      | 'agentDesktop.statusOn'
      | 'agentDesktop.statusOff'
      | 'agentDesktop.statusNeedsPermission'
      | 'cameraSettings.statusNoCamera';
    tone: SummaryTone;
  };

/** A 0–1 progress as a whole percentage (0 when unknown). */
export function percent(progress: number | undefined): number {
  return Math.round(Math.min(1, Math.max(0, progress ?? 0)) * 100);
}

/** The agent browser's chip on the overview (the desktop's `browserSummary`). */
export function browserSummary(settings: AgentDesktopSettings): ToolSummary {
  const chromium = settings.browser?.chromium;
  if (!chromium) return { label: 'agentDesktop.statusUpdateBackend', tone: 'warning' };
  if (chromium.installed) {
    return settings.browser?.available === false
      ? { label: 'agentDesktop.statusUnavailable', tone: 'warning' }
      : { label: 'agentDesktop.statusReady', tone: 'success' };
  }
  if (chromium.downloading) return { label: 'agentDesktop.statusDownloading', progress: percent(chromium.progress), tone: 'default' };
  return { label: 'agentDesktop.statusNotInstalled', tone: chromium.error ? 'danger' : 'warning' };
}

/** Computer Use's chip on the overview (the desktop's `computerSummary`). */
export function computerSummary(settings: AgentDesktopSettings): ToolSummary {
  const computer = settings.computer;
  if (!computer) return { label: 'agentDesktop.statusUpdateBackend', tone: 'warning' };
  if (!computer.supported) return { label: 'agentDesktop.statusUnavailable', tone: 'default' };
  if (!settings.computerEnabled) return { label: 'agentDesktop.statusOff', tone: 'default' };
  return computer.permissions.screen && computer.permissions.accessibility
    ? { label: 'agentDesktop.statusOn', tone: 'success' }
    : { label: 'agentDesktop.statusNeedsPermission', tone: 'warning' };
}

/** The agent camera's chip on the overview (the desktop's `cameraSummaryStatus` and `cameraSummary`). */
export function cameraSummary(settings: AgentDesktopSettings): ToolSummary {
  const camera = settings.camera;
  if (!camera) return { label: 'agentDesktop.statusUpdateBackend', tone: 'warning' };
  if (!camera.supported) return { label: 'agentDesktop.statusUnavailable', tone: 'default' };
  if (!settings.cameraEnabled) return { label: 'agentDesktop.statusOff', tone: 'default' };
  if (camera.permission !== 'granted') return { label: 'agentDesktop.statusNeedsPermission', tone: 'warning' };
  return camera.devices.some((device) => device.allowed && device.connected)
    ? { label: 'agentDesktop.statusOn', tone: 'success' }
    : { label: 'cameraSettings.statusNoCamera', tone: 'warning' };
}

/** How often the pages read the settings again while shown: Chromium downloads and host permissions change elsewhere. */
export const SETTINGS_POLL_MS = 5000;
/** While the person at the host grants a permission, or a download runs, the pages follow it closely. */
export const SETTINGS_FAST_POLL_MS = 1500;

export function settingsPollInterval(settings: AgentDesktopSettings | null | undefined): number {
  if (!settings) return SETTINGS_POLL_MS;
  const busy = settings.computer?.permissionRequest !== undefined
    || settings.camera?.permissionRequest === true
    || settings.browser?.chromium.downloading === true
    || settings.browser?.engines?.kitesurf.downloading === true
    || settings.computerEngines?.agentDesktop.downloading === true;
  return busy ? SETTINGS_FAST_POLL_MS : SETTINGS_POLL_MS;
}

/** A workspace as the profile pages need it. */
export type ProfileWorkspace = { id: string; name: string; path: string };

/**
 * The key the backend files a workspace's browser profile under: its id,
 * else its path (`agent_browser::open`, the desktop's `workspace.id || workspace.path`).
 */
export function workspaceProfileKey(workspace: Pick<ProfileWorkspace, 'id' | 'path'>): string {
  return workspace.id || workspace.path;
}

/** A workspace key's readable name: the known workspace's, else the key's last path segment. */
export function workspaceLabel(key: string, workspaces: readonly ProfileWorkspace[]): string {
  const known = workspaces.find((workspace) => workspace.id === key || (workspace.path && workspace.path === key));
  return known?.name || key.split(/[\\/]/).filter(Boolean).pop() || key;
}

/** The workspaces a profile serves, by name (the desktop's `usedBy`). */
export function profileUsers(profiles: AgentBrowserProfiles, profileId: string, workspaces: readonly ProfileWorkspace[]): string[] {
  return Object.entries(profiles.workspaces)
    .filter(([, id]) => id === profileId)
    .map(([key]) => workspaceLabel(key, workspaces));
}
