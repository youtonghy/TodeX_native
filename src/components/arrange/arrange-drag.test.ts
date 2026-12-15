import { DAY_MINUTES, SCHEDULE_STEP } from '../../session/arrange';
import {
  ARRANGE_EDGE_ZONE_X,
  ARRANGE_EDGE_ZONE_Y,
  ARRANGE_MAX_SCROLL_SPEED_X,
  ARRANGE_MAX_SCROLL_SPEED_Y,
  ARRANGE_SLOT_HEIGHT,
  ARRANGE_SLOTS_PER_DAY,
  computeArrangeDayWidth,
  computeEdgeScrollVelocity,
  computeInitialScrollY,
  resolveArrangeDropTarget,
  shouldCommitArrangeDrop,
  slotFromTapY,
} from './arrange-drag';

test('computeArrangeDayWidth picks 3, 5, or 7 full columns by available width', () => {
  expect(computeArrangeDayWidth(0)).toBe(104);
  expect(computeArrangeDayWidth(320)).toBe(106);
  expect(computeArrangeDayWidth(420)).toBe(140);
  expect(computeArrangeDayWidth(500)).toBe(100);
  expect(computeArrangeDayWidth(650)).toBe(130);
  expect(computeArrangeDayWidth(672)).toBe(96);
  expect(computeArrangeDayWidth(840)).toBe(120);
});

test('computeInitialScrollY focuses roughly one hour before now and clamps to bounds', () => {
  // 00:15 -> clamped to top (0)
  expect(computeInitialScrollY(15, ARRANGE_SLOT_HEIGHT, 480)).toBe(0);
  // 10:00 -> focuses at 09:00 (18 slots * 32 = 576)
  expect(computeInitialScrollY(10 * 60, ARRANGE_SLOT_HEIGHT, 480)).toBe(576);
  // 23:45 -> clamped to bottom (1536 - 480 = 1056)
  expect(computeInitialScrollY(23 * 60 + 45, ARRANGE_SLOT_HEIGHT, 480)).toBe(1056);
  // Viewport taller than full day -> 0
  expect(computeInitialScrollY(12 * 60, ARRANGE_SLOT_HEIGHT, 1800)).toBe(0);
});

test('resolveArrangeDropTarget maps coordinates with scroll and grabOffsetY, and guards past/out-of-bounds', () => {
  const base = {
    viewportWidth: 330,
    viewportHeight: 480,
    scrollX: 110, // scrolled 1 day right
    scrollY: 320, // scrolled 5 hours (10 slots) down -> top is 05:00
    dayWidth: 110,
    slotHeight: ARRANGE_SLOT_HEIGHT,
    grabOffsetY: ARRANGE_SLOT_HEIGHT / 2,
    earliestMinutes: 10 * 60, // today 10:00
  };

  // Finger inside day 1 (scrollX 110 + x 55 = 165 -> day 1), at slot 10+6=16 (08:00) -> day 1 08:00 is valid (past only checks < earliest)
  expect(resolveArrangeDropTarget({
    ...base,
    pointerViewportX: 55,
    pointerViewportY: 6 * ARRANGE_SLOT_HEIGHT + ARRANGE_SLOT_HEIGHT / 2,
  })).toEqual({
    inside: true,
    dayIndex: 1,
    slotInDay: 16,
    minutes: DAY_MINUTES + 16 * SCHEDULE_STEP,
    past: false,
    valid: true,
  });

  // Grabbing a 2-hour placed card near its middle (grabOffsetY = 64 pt) keeps its top at 14:00 (slot 28)
  expect(resolveArrangeDropTarget({
    ...base,
    scrollX: 0,
    scrollY: 640, // scrolled to 10:00 (20 slots)
    grabOffsetY: 2 * ARRANGE_SLOT_HEIGHT,
    pointerViewportX: 40,
    pointerViewportY: 10 * ARRANGE_SLOT_HEIGHT, // 10:00 + 5h = 15:00 finger -> top at 14:00
  })).toEqual({
    inside: true,
    dayIndex: 0,
    slotInDay: 28,
    minutes: 28 * SCHEDULE_STEP,
    past: false,
    valid: true,
  });

  // Today before earliest (09:30 < 10:00) -> inside, past, invalid
  expect(resolveArrangeDropTarget({
    ...base,
    scrollX: 0,
    scrollY: 15 * ARRANGE_SLOT_HEIGHT,
    pointerViewportX: 40,
    pointerViewportY: 4 * ARRANGE_SLOT_HEIGHT + ARRANGE_SLOT_HEIGHT / 2,
  })).toEqual({
    inside: true,
    dayIndex: 0,
    slotInDay: 19,
    minutes: 19 * SCHEDULE_STEP,
    past: true,
    valid: false,
  });

  // Boundary clamp at 00:00 and 23:30
  expect(resolveArrangeDropTarget({
    ...base,
    scrollX: 0,
    scrollY: 0,
    earliestMinutes: 0,
    pointerViewportX: 10,
    pointerViewportY: 2,
  }).slotInDay).toBe(0);
  expect(resolveArrangeDropTarget({
    ...base,
    scrollX: 660,
    scrollY: ARRANGE_SLOTS_PER_DAY * ARRANGE_SLOT_HEIGHT - 480,
    pointerViewportX: 320,
    pointerViewportY: 478,
  })).toMatchObject({
    inside: true,
    dayIndex: 6,
    slotInDay: 47,
    minutes: 6 * DAY_MINUTES + 47 * SCHEDULE_STEP,
    valid: true,
  });

  // Above the grid (in the waiting dock) or right/left outside -> outside & invalid
  expect(resolveArrangeDropTarget({ ...base, pointerViewportX: 50, pointerViewportY: -10 })).toEqual({
    inside: false,
    dayIndex: -1,
    slotInDay: -1,
    minutes: null,
    past: false,
    valid: false,
  });
  expect(resolveArrangeDropTarget({ ...base, pointerViewportX: -5, pointerViewportY: 100 }).inside).toBe(false);
  expect(resolveArrangeDropTarget({ ...base, pointerViewportX: 335, pointerViewportY: 100 }).inside).toBe(false);
});

test('computeEdgeScrollVelocity accelerates smoothly near edges and stops in center, bounds, or dock', () => {
  const base = {
    viewportWidth: 330,
    viewportHeight: 480,
    scrollX: 100,
    scrollY: 200,
    maxScrollX: 440,
    maxScrollY: 1056,
  };

  // Center dead zone -> zero
  expect(computeEdgeScrollVelocity({ ...base, pointerViewportX: 165, pointerViewportY: 240 })).toEqual({ vx: 0, vy: 0 });

  // Above viewport (waiting dock) -> zero (must not auto-scroll up before entering grid)
  expect(computeEdgeScrollVelocity({ ...base, pointerViewportX: 165, pointerViewportY: -12 })).toEqual({ vx: 0, vy: 0 });

  // Top edge halfway in -> negative half speed
  expect(computeEdgeScrollVelocity({
    ...base,
    pointerViewportX: 165,
    pointerViewportY: ARRANGE_EDGE_ZONE_Y / 2,
  })).toEqual({ vx: 0, vy: -ARRANGE_MAX_SCROLL_SPEED_Y / 2 });

  // Bottom edge right at bottom -> full positive speed
  expect(computeEdgeScrollVelocity({
    ...base,
    pointerViewportX: 165,
    pointerViewportY: base.viewportHeight,
  })).toEqual({ vx: 0, vy: ARRANGE_MAX_SCROLL_SPEED_Y });

  // Left and right edges
  expect(computeEdgeScrollVelocity({
    ...base,
    pointerViewportX: ARRANGE_EDGE_ZONE_X / 4,
    pointerViewportY: 240,
  })).toEqual({ vx: -0.75 * ARRANGE_MAX_SCROLL_SPEED_X, vy: 0 });
  expect(computeEdgeScrollVelocity({
    ...base,
    pointerViewportX: base.viewportWidth,
    pointerViewportY: 240,
  })).toEqual({ vx: ARRANGE_MAX_SCROLL_SPEED_X, vy: 0 });

  // Already at scroll boundary -> clamped to zero
  expect(computeEdgeScrollVelocity({
    ...base,
    scrollX: 0,
    scrollY: 0,
    pointerViewportX: 0,
    pointerViewportY: 0,
  })).toEqual({ vx: 0, vy: 0 });
  expect(computeEdgeScrollVelocity({
    ...base,
    scrollX: base.maxScrollX,
    scrollY: base.maxScrollY,
    pointerViewportX: base.viewportWidth,
    pointerViewportY: base.viewportHeight,
  })).toEqual({ vx: 0, vy: 0 });
});

test('slotFromTapY and shouldCommitArrangeDrop handle slot tapping and same-slot no-ops', () => {
  expect(slotFromTapY(-5, ARRANGE_SLOT_HEIGHT)).toBe(0);
  expect(slotFromTapY(0, ARRANGE_SLOT_HEIGHT)).toBe(0);
  expect(slotFromTapY(31.9, ARRANGE_SLOT_HEIGHT)).toBe(0);
  expect(slotFromTapY(32, ARRANGE_SLOT_HEIGHT)).toBe(1);
  expect(slotFromTapY(9999, ARRANGE_SLOT_HEIGHT)).toBe(ARRANGE_SLOTS_PER_DAY - 1);

  expect(shouldCommitArrangeDrop(null, undefined)).toBe(false);
  expect(shouldCommitArrangeDrop(600, 600)).toBe(false);
  expect(shouldCommitArrangeDrop(630, 600)).toBe(true);
  expect(shouldCommitArrangeDrop(600, undefined)).toBe(true);
});
