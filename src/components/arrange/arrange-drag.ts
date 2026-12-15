import { ARRANGE_DAYS, DAY_MINUTES, SCHEDULE_STEP } from '../../session/arrange';

/** Height of a 30-minute row on the 7-day schedule grid (64 pt per hour). */
export const ARRANGE_SLOT_HEIGHT = 32;
/** Sticky left time-axis column width. */
export const ARRANGE_TIME_AXIS_WIDTH = 44;
/** Sticky day-header row height. */
export const ARRANGE_HEADER_HEIGHT = 48;
/** Number of 30-minute slots in one day (48). */
export const ARRANGE_SLOTS_PER_DAY = DAY_MINUTES / SCHEDULE_STEP;
/** Long-press hold duration before drag activates (ms). */
export const ARRANGE_LONG_PRESS_MS = 220;
/** Vertical edge auto-scroll trigger zone inside the grid viewport (pt). */
export const ARRANGE_EDGE_ZONE_Y = 48;
/** Horizontal edge auto-scroll trigger zone inside the grid viewport (pt). */
export const ARRANGE_EDGE_ZONE_X = 44;
/** Maximum vertical edge auto-scroll speed (pt/s). */
export const ARRANGE_MAX_SCROLL_SPEED_Y = 360;
/** Maximum horizontal edge auto-scroll speed (pt/s). */
export const ARRANGE_MAX_SCROLL_SPEED_X = 320;
/** Visual upward lift for floating waiting-task pills so the thumb does not cover the title. */
export const ARRANGE_WAITING_DRAG_LIFT_Y = 26;

const MIN_MOBILE_DAY_WIDTH = 96;
const WIDE_BOARD_MIN_WIDTH = 672;
const MEDIUM_BOARD_MIN_WIDTH = 450;

export type ArrangeDropTargetInput = {
  /** Pointer X relative to the visible day-columns viewport left edge. */
  pointerViewportX: number;
  /** Pointer Y relative to the visible day-columns viewport top edge. */
  pointerViewportY: number;
  viewportWidth: number;
  viewportHeight: number;
  scrollX: number;
  scrollY: number;
  dayWidth: number;
  slotHeight: number;
  /** Finger offset from the top edge of the card being dragged. */
  grabOffsetY: number;
  /** First non-past minute on the week window (`week.earliest`). */
  earliestMinutes: number;
};

export type ArrangeDropTarget = {
  inside: boolean;
  dayIndex: number;
  slotInDay: number;
  minutes: number | null;
  past: boolean;
  valid: boolean;
};

export type EdgeScrollInput = {
  pointerViewportX: number;
  pointerViewportY: number;
  viewportWidth: number;
  viewportHeight: number;
  scrollX: number;
  scrollY: number;
  maxScrollX: number;
  maxScrollY: number;
  edgeZoneX?: number;
  edgeZoneY?: number;
  maxSpeedX?: number;
  maxSpeedY?: number;
};

/**
 * Picks a column width that shows full columns cleanly across form factors:
 * 3 days on phones, 5 days on medium panes/foldables, and all 7 on wide screens.
 */
export function computeArrangeDayWidth(availableWidth: number): number {
  'worklet';
  if (availableWidth <= 0) return 104;
  if (availableWidth >= WIDE_BOARD_MIN_WIDTH) return Math.floor(availableWidth / ARRANGE_DAYS);
  if (availableWidth >= MEDIUM_BOARD_MIN_WIDTH) return Math.floor(availableWidth / 5);
  return Math.max(MIN_MOBILE_DAY_WIDTH, Math.floor(availableWidth / 3));
}

/**
 * Computes the initial vertical scroll offset so the board opens roughly
 * one hour before `nowMinutes` instead of starting at midnight's past slots.
 */
export function computeInitialScrollY(nowMinutes: number, slotHeight: number, viewportHeight: number): number {
  'worklet';
  const totalHeight = ARRANGE_SLOTS_PER_DAY * slotHeight;
  const maxScrollY = Math.max(0, totalHeight - Math.max(0, viewportHeight));
  const targetMinutes = Math.max(0, nowMinutes - 60);
  const rawY = (targetMinutes / SCHEDULE_STEP) * slotHeight;
  const clamped = Math.min(maxScrollY, Math.max(0, rawY));
  return clamped === 0 ? 0 : clamped;
}

/**
 * Resolves a drag pointer position inside the day-columns viewport into a
 * snapped 30-minute slot across the 7-day board, rejecting out-of-bounds and past slots.
 */
export function resolveArrangeDropTarget(input: ArrangeDropTargetInput): ArrangeDropTarget {
  'worklet';
  const {
    pointerViewportX,
    pointerViewportY,
    viewportWidth,
    viewportHeight,
    scrollX,
    scrollY,
    dayWidth,
    slotHeight,
    grabOffsetY,
    earliestMinutes,
  } = input;

  if (
    viewportWidth <= 0
    || viewportHeight <= 0
    || dayWidth <= 0
    || slotHeight <= 0
    || pointerViewportX < 0
    || pointerViewportX > viewportWidth
    || pointerViewportY < 0
    || pointerViewportY > viewportHeight
  ) {
    return { inside: false, dayIndex: -1, slotInDay: -1, minutes: null, past: false, valid: false };
  }

  const canvasX = pointerViewportX + scrollX;
  const rawDay = Math.floor(canvasX / dayWidth);
  const dayIndex = Math.max(0, Math.min(ARRANGE_DAYS - 1, rawDay));

  const cardTopCanvasY = pointerViewportY + scrollY - grabOffsetY;
  const rawSlot = Math.round(cardTopCanvasY / slotHeight);
  const clampedSlot = Math.max(0, Math.min(ARRANGE_SLOTS_PER_DAY - 1, rawSlot));
  const slotInDay = clampedSlot === 0 ? 0 : clampedSlot;

  const minutes = dayIndex * DAY_MINUTES + slotInDay * SCHEDULE_STEP;
  const past = minutes < earliestMinutes;
  return {
    inside: true,
    dayIndex,
    slotInDay,
    minutes,
    past,
    valid: !past,
  };
}

/**
 * Computes four-way edge auto-scroll velocities (pt/s) while dragging near the
 * grid viewport boundaries; stays zero in the center dead zone and outside the grid.
 */
export function computeEdgeScrollVelocity(input: EdgeScrollInput): { vx: number; vy: number } {
  'worklet';
  const {
    pointerViewportX,
    pointerViewportY,
    viewportWidth,
    viewportHeight,
    scrollX,
    scrollY,
    maxScrollX,
    maxScrollY,
    edgeZoneX = ARRANGE_EDGE_ZONE_X,
    edgeZoneY = ARRANGE_EDGE_ZONE_Y,
    maxSpeedX = ARRANGE_MAX_SCROLL_SPEED_X,
    maxSpeedY = ARRANGE_MAX_SCROLL_SPEED_Y,
  } = input;

  if (
    viewportWidth <= 0
    || viewportHeight <= 0
    || pointerViewportX < 0
    || pointerViewportX > viewportWidth
    || pointerViewportY < 0
    || pointerViewportY > viewportHeight
  ) {
    return { vx: 0, vy: 0 };
  }

  const zoneX = Math.min(edgeZoneX, viewportWidth * 0.3);
  const zoneY = Math.min(edgeZoneY, viewportHeight * 0.3);

  let vx = 0;
  if (maxScrollX > 0 && zoneX > 0) {
    if (pointerViewportX < zoneX && scrollX > 0) {
      vx = -((zoneX - pointerViewportX) / zoneX) * maxSpeedX;
    } else if (pointerViewportX > viewportWidth - zoneX && scrollX < maxScrollX) {
      vx = ((pointerViewportX - (viewportWidth - zoneX)) / zoneX) * maxSpeedX;
    }
  }

  let vy = 0;
  if (maxScrollY > 0 && zoneY > 0) {
    if (pointerViewportY < zoneY && scrollY > 0) {
      vy = -((zoneY - pointerViewportY) / zoneY) * maxSpeedY;
    } else if (pointerViewportY > viewportHeight - zoneY && scrollY < maxScrollY) {
      vy = ((pointerViewportY - (viewportHeight - zoneY)) / zoneY) * maxSpeedY;
    }
  }

  return {
    vx: vx === 0 ? 0 : vx,
    vy: vy === 0 ? 0 : vy,
  };
}

/** Converts a vertical tap Y offset inside a day column into a clamped slot index (0..47). */
export function slotFromTapY(localY: number, slotHeight: number): number {
  'worklet';
  if (slotHeight <= 0) return 0;
  const raw = Math.floor(localY / slotHeight);
  const clamped = Math.max(0, Math.min(ARRANGE_SLOTS_PER_DAY - 1, raw));
  return clamped === 0 ? 0 : clamped;
}

/** True only when a drop resolved to a valid slot different from the card's original slot. */
export function shouldCommitArrangeDrop(targetMinutes: number | null, originMinutes: number | undefined): boolean {
  'worklet';
  if (targetMinutes === null) return false;
  if (originMinutes !== undefined && targetMinutes === originMinutes) return false;
  return true;
}
