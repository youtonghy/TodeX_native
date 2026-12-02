import {
  DESKTOP_CAMERA_KIND,
  type AgentCameraCapture,
  type AgentCameraLimits,
  type DesktopCameraDetails,
} from '@todex/protocol/agentDesktop';
import type { PendingRequest } from '@todex/protocol/todex';

/**
 * The agent camera (`camera_*`, TodeX_backend `docs/API.md`, Agent 摄像头):
 * the camera is the backend computer's, so the phone only approves its
 * cards, watches a recording and edits the settings. What those screens
 * derive from the backend's answers lives here, ported from the desktop's
 * `components/AgentCamera.tsx` and `components/CameraSettings.tsx`.
 */

/** Polling cadence of a camera preview while it is shown (the desktop's `PREVIEW_INTERVAL_MS`). */
export const CAMERA_PREVIEW_INTERVAL_MS = 400;
/** The recording view also reads progress; a slower beat is enough (`LIVE_INTERVAL_MS`). */
export const CAMERA_LIVE_INTERVAL_MS = 1000;
/** After a failed frame (camera starting, card answered): wait longer (`RETRY_MS`). */
export const CAMERA_RETRY_MS = 1500;

/** The settings page's session length and frame count choices (`MAX_MINUTES`, `MAX_FRAMES`). */
export const CAMERA_MAX_MINUTES = [1, 5, 10, 30, 60] as const;
export const CAMERA_MAX_FRAMES = [100, 300, 600, 1000, 2000] as const;

/** The fps shown on sliders and chips: at most one decimal (the desktop's `formatFps`). */
export function formatFps(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** A recording's elapsed time as mm:ss. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

/** The fixed choices with the current value added in order when it is not one of them (the desktop's `minuteChoices` / `frameChoices`). */
export function choicesWith(choices: readonly number[], current: number): number[] {
  return choices.includes(current) ? [...choices] : [...choices, current].sort((a, b) => a - b);
}

/** Whole minutes of a session limit in seconds, as the settings page shows them. */
export function sessionMinutes(maxSeconds: number): number {
  return Math.round(maxSeconds / 60);
}

/** The card's limit hint in minutes, at least one. */
export function cardMinutes(maxSeconds: number): number {
  return Math.max(1, Math.round(maxSeconds / 60));
}

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRange(value: unknown): { min: number; max: number } | undefined {
  if (!isRecord(value) || typeof value.min !== 'number' || typeof value.max !== 'number') return undefined;
  return { min: value.min, max: value.max };
}

function readCapture(value: unknown): AgentCameraCapture | undefined {
  if (!isRecord(value)) return undefined;
  const { mode, fps, sensitivity } = value;
  if ((mode !== 'fixed' && mode !== 'dynamic') || typeof fps !== 'number' || typeof sensitivity !== 'number') return undefined;
  return { mode, fps, sensitivity };
}

/**
 * The card's details, when the request is a well-formed camera card (the
 * desktop's `cameraRequestDetails`); other requests, and camera cards this
 * client cannot read, get the plain buttons.
 */
export function cameraRequestDetails(request: PendingRequest): DesktopCameraDetails | undefined {
  if (request.data.kind !== DESKTOP_CAMERA_KIND) return undefined;
  const details: unknown = request.data.details;
  if (!isRecord(details) || typeof details.deviceId !== 'string' || !Array.isArray(details.devices)) return undefined;
  const devices: { id: string; name: string }[] = [];
  for (const device of details.devices) {
    if (!isRecord(device) || typeof device.id !== 'string') continue;
    devices.push({ id: device.id, name: typeof device.name === 'string' && device.name ? device.name : device.id });
  }
  const capture = readCapture(details.capture);
  const limits = isRecord(details.limits) ? details.limits : undefined;
  const fps = readRange(limits?.fps);
  const sensitivity = readRange(limits?.sensitivity);
  if (devices.length === 0 || !capture || !fps || !sensitivity) return undefined;
  return {
    host: typeof details.host === 'string' ? details.host : '',
    devices,
    deviceId: details.deviceId,
    capture,
    maxSeconds: typeof details.maxSeconds === 'number' ? details.maxSeconds : 600,
    maxFrames: typeof details.maxFrames === 'number' ? details.maxFrames : 600,
    limits: { fps, sensitivity },
  };
}

/** A capture with one of its values changed, kept inside the limits (a slider step may overshoot). */
export function clampCapture(capture: AgentCameraCapture, limits: Pick<AgentCameraLimits, 'fps' | 'sensitivity'>): AgentCameraCapture {
  const clamp = (value: number, range: { min: number; max: number }) => Math.min(range.max, Math.max(range.min, value));
  return { mode: capture.mode, fps: clamp(capture.fps, limits.fps), sensitivity: clamp(capture.sensitivity, limits.sensitivity) };
}
