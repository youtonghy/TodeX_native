import type { PendingRequest } from '@todex/protocol/todex';
import { cameraRequestDetails, choicesWith, clampCapture, formatElapsed, formatFps } from './agentCamera';

const request = (kind: string, details: unknown): PendingRequest => ({
  requestId: 'r1',
  requestType: 'permission',
  title: 'camera_start',
  event: { type: 'permission.requested', payload: {} },
  data: { kind, details },
});

const details = {
  host: 'studio',
  devices: [{ id: 'cam-1', name: 'FaceTime HD' }, { id: 'cam-2', name: '' }, { name: 'no id' }],
  deviceId: 'cam-1',
  capture: { mode: 'dynamic', fps: 1, sensitivity: 50 },
  maxSeconds: 600,
  maxFrames: 600,
  limits: { fps: { min: 0.2, max: 5 }, sensitivity: { min: 1, max: 100 } },
};

test('a camera card reads its devices, capture and limits; others and malformed cards are not camera cards', () => {
  expect(cameraRequestDetails(request('desktop_camera', details))).toEqual({
    ...details,
    // A nameless camera shows its id; entries without an id are dropped.
    devices: [{ id: 'cam-1', name: 'FaceTime HD' }, { id: 'cam-2', name: 'cam-2' }],
  });
  expect(cameraRequestDetails(request('desktop_browser', details))).toBeUndefined();
  expect(cameraRequestDetails(request('desktop_camera', { ...details, devices: [] }))).toBeUndefined();
  expect(cameraRequestDetails(request('desktop_camera', { ...details, capture: { mode: 'burst', fps: 1, sensitivity: 50 } }))).toBeUndefined();
  expect(cameraRequestDetails(request('desktop_camera', { ...details, limits: { fps: { min: 0.2, max: 5 } } }))).toBeUndefined();
  expect(cameraRequestDetails(request('desktop_camera', null))).toBeUndefined();
});

test('rates, elapsed times and limit choices read as on the desktop', () => {
  expect(formatFps(0.25)).toBe('0.3');
  expect(formatFps(2)).toBe('2');
  expect(formatElapsed(0)).toBe('00:00');
  expect(formatElapsed(125_900)).toBe('02:05');
  expect(choicesWith([1, 5, 10], 5)).toEqual([1, 5, 10]);
  expect(choicesWith([1, 5, 10], 7)).toEqual([1, 5, 7, 10]);
  const limits = { fps: { min: 0.2, max: 5 }, sensitivity: { min: 1, max: 100 } };
  expect(clampCapture({ mode: 'fixed', fps: 5.04, sensitivity: 0 }, limits)).toEqual({ mode: 'fixed', fps: 5, sensitivity: 1 });
});
