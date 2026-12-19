import * as Haptics from 'expo-haptics';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, useExclusiveGestures, useNativeGesture, usePanGesture, useTapGesture, type NativeGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  ReduceMotion,
  measure,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withSpring,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { Button } from '@todex/beui/beui/components/button';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { useReducedMotionPreference } from '@todex/beui/beui/hooks/use-reduced-motion';
import { useLocale, useT } from '../../i18n';
import {
  ARRANGE_DAYS,
  ARRANGE_DEFAULT_DURATION,
  ARRANGE_DURATIONS,
  DAY_MINUTES,
  SCHEDULE_STEP,
  formatArrangeDuration,
  formatArrangeSlot,
  layoutArrangeDay,
  type ArrangeEntry,
  type ArrangeWeek as ArrangeWeekWindow,
  type PlacedDayItem,
} from '../../session/arrange';
import { ChoiceChips } from '../kanban/choice-chips';
import { Dialog } from '../dialog';
import { Icon, iconSource } from '../icon';
import { Notice } from '../notice';
import { Tag } from '../tag';
import { Text } from '../text';
import {
  ARRANGE_HEADER_HEIGHT,
  ARRANGE_LONG_PRESS_MS,
  ARRANGE_SLOT_HEIGHT,
  ARRANGE_SLOTS_PER_DAY,
  ARRANGE_TIME_AXIS_WIDTH,
  ARRANGE_WAITING_DRAG_LIFT_Y,
  computeArrangeDayWidth,
  computeEdgeScrollVelocity,
  computeInitialScrollY,
  resolveArrangeDropTarget,
  shouldCommitArrangeDrop,
  slotFromTapY,
} from './arrange-drag';

export type ArrangeBoardItem = {
  id: string;
  entry: ArrangeEntry;
  title: string;
  agent?: string;
  detail?: string;
  duration: number;
  at?: number;
  locked?: boolean;
  draft?: boolean;
};

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const ALL_AGENTS = '__all__';
const GRID_HEIGHT = ARRANGE_SLOTS_PER_DAY * ARRANGE_SLOT_HEIGHT;
const LIFT_TIMING = { duration: 140, easing: Easing.bezier(0.23, 1, 0.32, 1), reduceMotion: ReduceMotion.System };
const LIFT_SPRING = { duration: 240, dampingRatio: 0.85, reduceMotion: ReduceMotion.System };

const pad2 = (value: number) => String(value).padStart(2, '0');

function dayClock(minutesFromDayStart: number): string {
  const clamped = Math.max(0, Math.min(DAY_MINUTES, minutesFromDayStart));
  return `${pad2(Math.floor(clamped / 60))}:${pad2(clamped % 60)}`;
}

function triggerHaptic(kind: 'lift' | 'tick' | 'drop') {
  if (kind === 'lift') {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
    return;
  }
  if (kind === 'drop') {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    return;
  }
  void Haptics.selectionAsync().catch(() => undefined);
}

type DragState = {
  isDragging: SharedValue<boolean>;
  sessionId: SharedValue<number>;
  activeId: SharedValue<string | null>;
  originMinutes: SharedValue<number | null>;
  isWaiting: SharedValue<boolean>;
  duration: SharedValue<number>;
  startTx: SharedValue<number>;
  startTy: SharedValue<number>;
  overlayBaseX: SharedValue<number>;
  overlayBaseY: SharedValue<number>;
  overlayWidth: SharedValue<number>;
  overlayHeight: SharedValue<number>;
  floatX: SharedValue<number>;
  floatY: SharedValue<number>;
  floatScale: SharedValue<number>;
  floatOpacity: SharedValue<number>;
  liftProgress: SharedValue<number>;
  grabOffsetY: SharedValue<number>;
  startPointerPageX: SharedValue<number>;
  startPointerPageY: SharedValue<number>;
  pointerPageX: SharedValue<number>;
  pointerPageY: SharedValue<number>;
  gridViewportPageX: SharedValue<number>;
  gridViewportPageY: SharedValue<number>;
  previewInside: SharedValue<boolean>;
  previewDay: SharedValue<number>;
  previewSlot: SharedValue<number>;
  previewMinutes: SharedValue<number | null>;
  previewPast: SharedValue<boolean>;
  previewValid: SharedValue<boolean>;
  scrollX: SharedValue<number>;
  scrollY: SharedValue<number>;
  viewportWidth: SharedValue<number>;
  viewportHeight: SharedValue<number>;
  maxScrollX: SharedValue<number>;
  maxScrollY: SharedValue<number>;
  dayWidth: SharedValue<number>;
  earliest: SharedValue<number>;
  reducedMotion: SharedValue<boolean>;
  boardOverlayRef: AnimatedRef<View>;
  gridViewportRef: AnimatedRef<View>;
};

type DragSessionCallbacks = {
  onActivate: (itemId: string, sessionId: number) => void;
  onFinish: (sessionId: number, commitId: string | null, commitMinutes: number | null) => void;
};

type OverflowSlot = {
  dayIndex: number;
  minutes: number;
  items: readonly ArrangeBoardItem[];
};

function updatePreview(drag: DragState, pageX: number, pageY: number) {
  'worklet';
  const pvx = pageX - (drag.gridViewportPageX.get() + ARRANGE_TIME_AXIS_WIDTH);
  const pvy = pageY - drag.gridViewportPageY.get();
  const target = resolveArrangeDropTarget({
    pointerViewportX: pvx,
    pointerViewportY: pvy,
    viewportWidth: drag.viewportWidth.get(),
    viewportHeight: drag.viewportHeight.get(),
    scrollX: drag.scrollX.get(),
    scrollY: drag.scrollY.get(),
    dayWidth: drag.dayWidth.get(),
    slotHeight: ARRANGE_SLOT_HEIGHT,
    grabOffsetY: drag.grabOffsetY.get(),
    earliestMinutes: drag.earliest.get(),
  });
  drag.previewInside.set(target.inside);
  drag.previewDay.set(target.dayIndex);
  drag.previewSlot.set(target.slotInDay);
  drag.previewMinutes.set(target.minutes);
  drag.previewPast.set(target.past);
  drag.previewValid.set(target.valid);
}

function resetDragSharedValues(drag: DragState) {
  'worklet';
  drag.isDragging.set(false);
  drag.activeId.set(null);
  drag.floatOpacity.set(0);
  drag.floatScale.set(1);
  drag.liftProgress.set(0);
  drag.previewInside.set(false);
  drag.previewMinutes.set(null);
  drag.previewValid.set(false);
  drag.previewPast.set(false);
}

/**
 * Isolated pill showing the current snapped drop slot during an active drag.
 * Only re-renders when discrete slot/state transitions occur.
 */
function DragStatusPill({ drag, week }: { drag: DragState; week: ArrangeWeekWindow }) {
  const t = useT();
  const [status, setStatus] = useState<{
    visible: boolean;
    tone: 'primary' | 'danger' | 'muted';
    label: string;
  }>({ visible: false, tone: 'muted', label: '' });
  const prevSlotRef = useRef<{ active: boolean; minutes: number | null }>({ active: false, minutes: null });

  const handleTransition = useCallback((
    isDragging: boolean,
    inside: boolean,
    past: boolean,
    minutes: number | null,
    durationMinutes: number,
  ) => {
    if (!isDragging) {
      prevSlotRef.current = { active: false, minutes: null };
      setStatus((current) => (current.visible ? { visible: false, tone: 'muted', label: '' } : current));
      return;
    }
    const wasActive = prevSlotRef.current.active;
    const prevMinutes = prevSlotRef.current.minutes;
    prevSlotRef.current = { active: true, minutes: inside && !past ? minutes : null };

    if (!inside || minutes === null) {
      setStatus({ visible: true, tone: 'muted', label: t('arrange.dragCancel') });
      return;
    }
    if (past) {
      setStatus({ visible: true, tone: 'danger', label: t('arrange.dragPast') });
      return;
    }
    if (wasActive && prevMinutes !== minutes) triggerHaptic('tick');
    const startOfDay = ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
    const endOfDay = Math.min(DAY_MINUTES, startOfDay + Math.max(SCHEDULE_STEP, durationMinutes));
    setStatus({
      visible: true,
      tone: 'primary',
      label: `${formatArrangeSlot(week, minutes)} – ${dayClock(endOfDay)}`,
    });
  }, [t, week]);

  useAnimatedReaction(
    () => {
      const active = drag.isDragging.get();
      const inside = drag.previewInside.get();
      const past = drag.previewPast.get();
      const minutes = drag.previewMinutes.get();
      const dur = drag.duration.get();
      return `${active ? 1 : 0}:${inside ? 1 : 0}:${past ? 1 : 0}:${minutes ?? -1}:${dur}`;
    },
    (key, previous) => {
      if (key === previous) return;
      scheduleOnRN(
        handleTransition,
        drag.isDragging.get(),
        drag.previewInside.get(),
        drag.previewPast.get(),
        drag.previewMinutes.get(),
        drag.duration.get(),
      );
    },
    [drag, handleTransition],
  );

  if (!status.visible) return null;
  const pillClass = status.tone === 'primary'
    ? 'border-primary bg-primary'
    : status.tone === 'danger'
      ? 'border-destructive bg-destructive'
      : 'border-border-strong bg-surface';
  const textClass = status.tone === 'muted' ? 'text-foreground' : 'text-on-primary';

  return (
    <View pointerEvents="none" className="absolute top-2 right-0 left-0 z-40 items-center px-3">
      <View className={`rounded-full border px-3 py-1 shadow-sm ${pillClass}`}>
        <Text size="xs" className={`font-semibold tabular-nums ${textClass}`}>{status.label}</Text>
      </View>
    </View>
  );
}

/** Compact waiting-task pill in the persistent dock above the calendar. */
const DraggableWaitingCard = memo(function DraggableWaitingCard({
  item,
  subtitle,
  selected,
  disabled,
  drag,
  callbacks,
  onSelect,
  onInspect,
}: {
  item: ArrangeBoardItem;
  subtitle: string;
  selected: boolean;
  disabled: boolean;
  drag: DragState;
  callbacks: DragSessionCallbacks;
  onSelect: (id: string) => void;
  onInspect: (item: ArrangeBoardItem) => void;
}) {
  const t = useT();
  const cardRef = useAnimatedRef<View>();
  const canDrag = !disabled && !item.locked;

  const pan = usePanGesture({
    enabled: canDrag,
    activateAfterLongPress: ARRANGE_LONG_PRESS_MS,
    failOffsetX: [-12, 12],
    failOffsetY: [-12, 12],
    cancelsJSResponder: true,
    shouldCancelWhenOutside: false,
    onActivate: (event) => {
      'worklet';
      const cardRect = measure(cardRef);
      const overlayRect = measure(drag.boardOverlayRef);
      const gridRect = measure(drag.gridViewportRef);
      if (!cardRect || !overlayRect || !gridRect) return;
      if (gridRect.width > ARRANGE_TIME_AXIS_WIDTH) drag.viewportWidth.set(gridRect.width - ARRANGE_TIME_AXIS_WIDTH);
      if (gridRect.height > 0) drag.viewportHeight.set(gridRect.height);
      drag.gridViewportPageX.set(gridRect.pageX);
      drag.gridViewportPageY.set(gridRect.pageY);

      const nextSessionId = drag.sessionId.get() + 1;
      drag.sessionId.set(nextSessionId);
      drag.isDragging.set(true);
      drag.activeId.set(item.id);
      drag.originMinutes.set(null);
      drag.isWaiting.set(true);
      drag.duration.set(item.duration);
      drag.startTx.set(event.translationX);
      drag.startTy.set(event.translationY);

      const baseX = cardRect.pageX - overlayRect.pageX;
      const baseY = cardRect.pageY - overlayRect.pageY;
      drag.overlayBaseX.set(baseX);
      drag.overlayBaseY.set(baseY);
      drag.overlayWidth.set(cardRect.width);
      drag.overlayHeight.set(cardRect.height);
      drag.floatX.set(baseX);
      drag.floatY.set(baseY);
      drag.floatOpacity.set(1);
      drag.grabOffsetY.set(ARRANGE_SLOT_HEIGHT / 2);

      if (drag.reducedMotion.get()) {
        drag.liftProgress.set(1);
        drag.floatScale.set(1);
      } else {
        drag.liftProgress.set(0);
        drag.liftProgress.set(withTiming(1, LIFT_TIMING));
        drag.floatScale.set(withSpring(1.03, LIFT_SPRING));
      }

      const px = cardRect.pageX + event.x;
      const py = cardRect.pageY + event.y;
      drag.startPointerPageX.set(px);
      drag.startPointerPageY.set(py);
      drag.pointerPageX.set(px);
      drag.pointerPageY.set(py);
      updatePreview(drag, px, py);
      scheduleOnRN(callbacks.onActivate, item.id, nextSessionId);
    },
    onUpdate: (event) => {
      'worklet';
      if (!drag.isDragging.get() || drag.activeId.get() !== item.id) return;
      const dx = event.translationX - drag.startTx.get();
      const dy = event.translationY - drag.startTy.get();
      drag.floatX.set(drag.overlayBaseX.get() + dx);
      drag.floatY.set(drag.overlayBaseY.get() + dy);
      const px = drag.startPointerPageX.get() + dx;
      const py = drag.startPointerPageY.get() + dy;
      drag.pointerPageX.set(px);
      drag.pointerPageY.set(py);
      updatePreview(drag, px, py);
    },
    onDeactivate: (event) => {
      'worklet';
      if (drag.activeId.get() !== item.id) return;
      const valid = !event.canceled && drag.previewValid.get();
      const targetMinutes = valid ? drag.previewMinutes.get() : null;
      const shouldCommit = valid && shouldCommitArrangeDrop(targetMinutes, undefined);
      const sid = drag.sessionId.get();
      resetDragSharedValues(drag);
      scheduleOnRN(callbacks.onFinish, sid, shouldCommit ? item.id : null, shouldCommit ? targetMinutes : null);
    },
    onFinalize: () => {
      'worklet';
      if (drag.activeId.get() !== item.id) return;
      const sid = drag.sessionId.get();
      resetDragSharedValues(drag);
      scheduleOnRN(callbacks.onFinish, sid, null, null);
    },
  });

  const tap = useTapGesture({
    maxDistance: 10,
    maxDuration: ARRANGE_LONG_PRESS_MS - 10,
    onDeactivate: (event) => {
      'worklet';
      if (!event.canceled) scheduleOnRN(onSelect, item.id);
    },
  });

  const gesture = useExclusiveGestures(pan, tap);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: drag.activeId.get() === item.id ? 0.25 : 1,
  }));

  return (
    <Animated.View
      style={animatedStyle}
      className={`w-[176px] flex-row items-center rounded-xl border ${selected ? 'border-primary bg-primary/10' : 'border-border bg-background'}`}
    >
      <GestureDetector gesture={gesture}>
        <View
          ref={cardRef}
          collapsable={false}
          accessible
          accessibilityRole="button"
          accessibilityState={{ selected }}
          accessibilityLabel={`${item.title} · ${subtitle}`}
          accessibilityHint={t('arrange.dragHint')}
          accessibilityActions={[{ name: 'activate' }]}
          onAccessibilityAction={() => onSelect(item.id)}
          className="min-w-0 flex-1 flex-row items-center gap-1.5 py-1.5 pl-2 pr-0.5"
        >
          <Icon name="grip-vertical" size={14} className="text-muted" />
          <View className="min-w-0 flex-1 gap-0.5">
            <Text size="xs" numberOfLines={1} className="font-medium text-foreground">{item.title}</Text>
            <Text size="xs" numberOfLines={1} className="text-[11px] text-muted">{subtitle}</Text>
          </View>
        </View>
      </GestureDetector>
      <Button
        size="icon"
        variant="ghost"
        className="mr-0.5 size-8"
        accessibilityLabel={t('arrange.actions', { title: item.title })}
        icon={iconSource('ellipsis-horizontal')}
        onPress={() => onInspect(item)}
      />
    </Animated.View>
  );
});

/** Scheduled or drafted card rendered inside a day column on the 7-day grid. */
const DraggablePlacedCard = memo(function DraggablePlacedCard({
  placed,
  dayIndex,
  selected,
  disabled,
  drag,
  callbacks,
  onInspect,
}: {
  placed: PlacedDayItem<ArrangeBoardItem>;
  dayIndex: number;
  selected: boolean;
  disabled: boolean;
  drag: DragState;
  callbacks: DragSessionCallbacks;
  onInspect: (item: ArrangeBoardItem) => void;
}) {
  const t = useT();
  const cardRef = useAnimatedRef<View>();
  const { item, start, end, lane, columns } = placed;
  const top = (start / SCHEDULE_STEP) * ARRANGE_SLOT_HEIGHT + 1;
  const height = Math.max(ARRANGE_SLOT_HEIGHT - 2, ((end - start) / SCHEDULE_STEP) * ARRANGE_SLOT_HEIGHT - 2);
  const colWidth = 100 / columns;
  const leftPct = lane * colWidth;
  const originMinutes = dayIndex * DAY_MINUTES + start;
  const canDrag = !disabled && !item.locked;

  const pan = usePanGesture({
    enabled: canDrag,
    activateAfterLongPress: ARRANGE_LONG_PRESS_MS,
    failOffsetX: [-12, 12],
    failOffsetY: [-12, 12],
    cancelsJSResponder: true,
    shouldCancelWhenOutside: false,
    onActivate: (event) => {
      'worklet';
      const cardRect = measure(cardRef);
      const overlayRect = measure(drag.boardOverlayRef);
      const gridRect = measure(drag.gridViewportRef);
      if (!cardRect || !overlayRect || !gridRect) return;
      if (gridRect.width > ARRANGE_TIME_AXIS_WIDTH) drag.viewportWidth.set(gridRect.width - ARRANGE_TIME_AXIS_WIDTH);
      if (gridRect.height > 0) drag.viewportHeight.set(gridRect.height);
      drag.gridViewportPageX.set(gridRect.pageX);
      drag.gridViewportPageY.set(gridRect.pageY);

      const nextSessionId = drag.sessionId.get() + 1;
      drag.sessionId.set(nextSessionId);
      drag.isDragging.set(true);
      drag.activeId.set(item.id);
      drag.originMinutes.set(originMinutes);
      drag.isWaiting.set(false);
      drag.duration.set(item.duration);
      drag.startTx.set(event.translationX);
      drag.startTy.set(event.translationY);

      const baseX = cardRect.pageX - overlayRect.pageX;
      const baseY = cardRect.pageY - overlayRect.pageY;
      drag.overlayBaseX.set(baseX);
      drag.overlayBaseY.set(baseY);
      drag.overlayWidth.set(cardRect.width);
      drag.overlayHeight.set(cardRect.height);
      drag.floatX.set(baseX);
      drag.floatY.set(baseY);
      drag.floatOpacity.set(1);
      drag.liftProgress.set(0);
      drag.floatScale.set(drag.reducedMotion.get() ? 1 : withSpring(1.03, LIFT_SPRING));
      drag.grabOffsetY.set(Math.max(0, Math.min(cardRect.height, event.y)));

      const px = cardRect.pageX + event.x;
      const py = cardRect.pageY + event.y;
      drag.startPointerPageX.set(px);
      drag.startPointerPageY.set(py);
      drag.pointerPageX.set(px);
      drag.pointerPageY.set(py);
      updatePreview(drag, px, py);
      scheduleOnRN(callbacks.onActivate, item.id, nextSessionId);
    },
    onUpdate: (event) => {
      'worklet';
      if (!drag.isDragging.get() || drag.activeId.get() !== item.id) return;
      const dx = event.translationX - drag.startTx.get();
      const dy = event.translationY - drag.startTy.get();
      drag.floatX.set(drag.overlayBaseX.get() + dx);
      drag.floatY.set(drag.overlayBaseY.get() + dy);
      const px = drag.startPointerPageX.get() + dx;
      const py = drag.startPointerPageY.get() + dy;
      drag.pointerPageX.set(px);
      drag.pointerPageY.set(py);
      updatePreview(drag, px, py);
    },
    onDeactivate: (event) => {
      'worklet';
      if (drag.activeId.get() !== item.id) return;
      const valid = !event.canceled && drag.previewValid.get();
      const targetMinutes = valid ? drag.previewMinutes.get() : null;
      const shouldCommit = valid && shouldCommitArrangeDrop(targetMinutes, originMinutes);
      const sid = drag.sessionId.get();
      resetDragSharedValues(drag);
      scheduleOnRN(callbacks.onFinish, sid, shouldCommit ? item.id : null, shouldCommit ? targetMinutes : null);
    },
    onFinalize: () => {
      'worklet';
      if (drag.activeId.get() !== item.id) return;
      const sid = drag.sessionId.get();
      resetDragSharedValues(drag);
      scheduleOnRN(callbacks.onFinish, sid, null, null);
    },
  });

  const tap = useTapGesture({
    maxDistance: 10,
    maxDuration: ARRANGE_LONG_PRESS_MS - 10,
    onDeactivate: (event) => {
      'worklet';
      if (!event.canceled) scheduleOnRN(onInspect, item);
    },
  });

  const gesture = useExclusiveGestures(pan, tap);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: drag.activeId.get() === item.id ? 0.25 : 1,
  }));

  const cardClass = item.locked
    ? 'border-border bg-surface opacity-85'
    : item.draft
      ? 'border-dashed border-primary bg-primary/15'
      : selected
        ? 'border-primary bg-primary/25'
        : 'border-primary/40 bg-primary/15';
  const accentClass = item.locked ? 'bg-muted/50' : 'bg-primary';

  return (
    <Animated.View
      style={[{ top, height, left: `${leftPct}%`, width: `${colWidth}%` }, animatedStyle]}
      className="absolute z-20 px-0.5"
    >
      <GestureDetector gesture={gesture}>
        <View
          ref={cardRef}
          collapsable={false}
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${item.title} · ${dayClock(start)}`}
          accessibilityHint={item.locked ? t('arrange.board.hintLocked') : t('arrange.board.hintMove')}
          accessibilityActions={[{ name: 'activate' }]}
          onAccessibilityAction={() => onInspect(item)}
          className={`h-full flex-row overflow-hidden rounded-md border ${cardClass}`}
        >
          <View className={`w-1 ${accentClass}`} />
          <View className="min-w-0 flex-1 justify-center px-1.5 py-0.5">
            <View className="flex-row items-center gap-1">
              {item.locked ? <Icon name="lock-closed-outline" size={10} className="text-muted" /> : null}
              <Text size="xs" numberOfLines={height >= 46 ? 2 : 1} className="min-w-0 flex-1 text-[11px] leading-tight font-medium text-foreground">
                {item.title}
              </Text>
            </View>
            {height >= 34 ? (
              <Text size="xs" numberOfLines={1} className="text-[10px] leading-tight tabular-nums text-muted">
                {dayClock(start)}
              </Text>
            ) : null}
          </View>
        </View>
      </GestureDetector>
    </Animated.View>
  );
});

/** Single day column with a column-level tap gesture, past shade, now line, cards, and overflow chips. */
const DayColumn = memo(function DayColumn({
  dayIndex,
  dayWidth,
  dayItems,
  earliest,
  nowMinutes,
  selectedId,
  disabled,
  drag,
  callbacks,
  onTapColumn,
  onInspect,
  onOpenOverflow,
}: {
  dayIndex: number;
  dayWidth: number;
  dayItems: readonly (ArrangeBoardItem & { at: number })[];
  earliest: number;
  nowMinutes: number;
  selectedId: string | null;
  disabled: boolean;
  drag: DragState;
  callbacks: DragSessionCallbacks;
  onTapColumn: (dayIndex: number, localY: number) => void;
  onInspect: (item: ArrangeBoardItem) => void;
  onOpenOverflow: (dayIndex: number, startMinutesInDay: number, dayItems: readonly (ArrangeBoardItem & { at: number })[]) => void;
}) {
  const t = useT();
  const layout = useMemo(() => layoutArrangeDay(dayItems), [dayItems]);
  const pastMinutes = Math.max(0, Math.min(DAY_MINUTES, earliest - dayIndex * DAY_MINUTES));
  const pastHeight = (pastMinutes / SCHEDULE_STEP) * ARRANGE_SLOT_HEIGHT;
  const isToday = dayIndex === 0;
  const showNow = isToday && nowMinutes >= 0 && nowMinutes < DAY_MINUTES;
  const nowTop = (nowMinutes / SCHEDULE_STEP) * ARRANGE_SLOT_HEIGHT;

  const colTap = useTapGesture({
    enabled: !disabled,
    maxDistance: 10,
    onDeactivate: (event) => {
      'worklet';
      if (!event.canceled) scheduleOnRN(onTapColumn, dayIndex, event.y);
    },
  });

  return (
    <View
      style={{ width: dayWidth, height: GRID_HEIGHT }}
      className={`relative ${dayIndex < ARRANGE_DAYS - 1 ? 'border-r border-border' : ''}`}
    >
      {pastHeight > 0 ? (
        <View
          pointerEvents="none"
          style={{ height: pastHeight }}
          className="absolute top-0 right-0 left-0 bg-surface/55 opacity-75"
        />
      ) : null}

      <GestureDetector gesture={colTap}>
        <View style={StyleSheet.absoluteFill} collapsable={false} />
      </GestureDetector>

      {showNow ? (
        <View pointerEvents="none" style={{ top: nowTop }} className="absolute right-0 left-0 z-10 flex-row items-center">
          <View className="-ml-1 size-2 rounded-full bg-primary" />
          <View className="h-0.5 flex-1 bg-primary" />
        </View>
      ) : null}

      {layout.placed.map((placed) => (
        <DraggablePlacedCard
          key={placed.item.id}
          placed={placed}
          dayIndex={dayIndex}
          selected={selectedId === placed.item.id}
          disabled={disabled}
          drag={drag}
          callbacks={callbacks}
          onInspect={onInspect}
        />
      ))}

      {layout.overflow.map(({ start, count }) => (
        <Pressable
          key={`overflow-${start}`}
          accessibilityRole="button"
          accessibilityLabel={t('arrange.board.more', { count })}
          onPress={() => onOpenOverflow(dayIndex, start, dayItems)}
          style={{ top: (start / SCHEDULE_STEP) * ARRANGE_SLOT_HEIGHT + 2, right: 2 }}
          className="absolute z-30 rounded border border-border-strong bg-surface px-1.5 py-0.5 active:opacity-70"
        >
          <Text size="xs" className="text-[10px] font-medium text-foreground">{t('arrange.board.more', { count })}</Text>
        </Pressable>
      ))}
    </View>
  );
});

/**
 * The Schedule page's interactive 7-day calendar board: collapsible horizontal
 * "To schedule" dock, sticky synced day headers, auto-scrolled dual-axis grid,
 * long-press drag-and-drop with edge auto-scroll & haptics, and fallback tap/dialog flows.
 */
export function ArrangeWeek({
  items,
  week,
  mode,
  applying = false,
  note,
  selectedId,
  onSelectId,
  onModeChange,
  onPlace,
  onPickExactTime,
  onDurationChange,
  onSendNow,
  onCancel,
  onOpen,
  bottomInset = 0,
  onOpenDetail,
}: {
  items: readonly ArrangeBoardItem[];
  week: ArrangeWeekWindow;
  mode: 'manual' | 'auto';
  applying?: boolean;
  note: string;
  selectedId: string | null;
  onSelectId: (id: string | null) => void;
  onModeChange: (mode: 'manual' | 'auto') => void;
  onPlace: (id: string, minutes: number) => void;
  onPickExactTime: (entry: ArrangeEntry) => void;
  onDurationChange: (entry: ArrangeEntry, minutes: number) => void;
  onSendNow: (entry: ArrangeEntry) => void;
  onCancel: (entry: ArrangeEntry) => void;
  onOpen: (entry: ArrangeEntry) => void;
  bottomInset?: number;
  onOpenDetail?: (entry: ArrangeEntry) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const reduce = useReducedMotionPreference();

  const [agentFilter, setAgentFilter] = useState<string>(ALL_AGENTS);
  const [boardWidth, setBoardWidth] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [waitingCollapsed, setWaitingCollapsed] = useState(false);
  const [inspectItem, setInspectItem] = useState<ArrangeBoardItem | null>(null);
  const [slotMinutes, setSlotMinutes] = useState<number | null>(null);
  const [overflowSlot, setOverflowSlot] = useState<OverflowSlot | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [dragCard, setDragCard] = useState<{ item: ArrangeBoardItem; subtitle: string; waiting: boolean } | null>(null);

  const agents = useMemo(() => [...new Set(items.map((item) => item.agent).filter((value): value is string => Boolean(value)))], [items]);
  const activeFilter = agentFilter !== ALL_AGENTS && agents.includes(agentFilter) ? agentFilter : ALL_AGENTS;
  const visible = useMemo(
    () => (activeFilter === ALL_AGENTS ? items : items.filter((item) => !item.agent || item.agent === activeFilter)),
    [items, activeFilter],
  );
  const waiting = useMemo(() => visible.filter((item) => item.at === undefined), [visible]);
  const daysItems = useMemo(() => Array.from({ length: ARRANGE_DAYS }, (_, dayIndex) => {
    const start = dayIndex * DAY_MINUTES;
    const end = start + DAY_MINUTES;
    return visible
      .filter((item): item is ArrangeBoardItem & { at: number } => item.at !== undefined && item.at >= start && item.at < end)
      .map((item) => ({ ...item, at: item.at - start }));
  }), [visible]);

  const selectedItem = selectedId ? visible.find((item) => item.id === selectedId) ?? null : null;
  const availableGridWidth = Math.max(0, boardWidth - ARRANGE_TIME_AXIS_WIDTH);
  const dayWidth = computeArrangeDayWidth(availableGridWidth);
  const totalGridWidth = dayWidth * ARRANGE_DAYS;
  const maxScrollX = Math.max(0, totalGridWidth - availableGridWidth);
  const maxScrollY = Math.max(0, GRID_HEIGHT - viewportHeight);
  const durationOptions = ARRANGE_DURATIONS.map((minutes) => ({
    id: String(minutes),
    label: formatArrangeDuration(minutes, locale),
  }));

  const boardOverlayRef = useAnimatedRef<View>();
  const gridViewportRef = useAnimatedRef<View>();
  const vScrollRef = useAnimatedRef<Animated.ScrollView>();
  const hScrollRef = useAnimatedRef<Animated.ScrollView>();

  const scrollX = useSharedValue(0);
  const scrollY = useSharedValue(0);
  const viewportWidthSV = useSharedValue(availableGridWidth);
  const viewportHeightSV = useSharedValue(viewportHeight);
  const maxScrollXSV = useSharedValue(maxScrollX);
  const maxScrollYSV = useSharedValue(maxScrollY);
  const dayWidthSV = useSharedValue(dayWidth);
  const earliestSV = useSharedValue(week.earliest);
  const reducedMotionSV = useSharedValue(reduce);

  const isDraggingSV = useSharedValue(false);
  const sessionIdSV = useSharedValue(0);
  const activeIdSV = useSharedValue<string | null>(null);
  const originMinutesSV = useSharedValue<number | null>(null);
  const isWaitingSV = useSharedValue(false);
  const durationSV = useSharedValue(ARRANGE_DEFAULT_DURATION);
  const startTxSV = useSharedValue(0);
  const startTySV = useSharedValue(0);
  const overlayBaseXSV = useSharedValue(0);
  const overlayBaseYSV = useSharedValue(0);
  const overlayWidthSV = useSharedValue(160);
  const overlayHeightSV = useSharedValue(52);
  const floatXSV = useSharedValue(0);
  const floatYSV = useSharedValue(0);
  const floatScaleSV = useSharedValue(1);
  const floatOpacitySV = useSharedValue(0);
  const liftProgressSV = useSharedValue(0);
  const grabOffsetYSV = useSharedValue(ARRANGE_SLOT_HEIGHT / 2);
  const startPointerPageXSV = useSharedValue(0);
  const startPointerPageYSV = useSharedValue(0);
  const pointerPageXSV = useSharedValue(0);
  const pointerPageYSV = useSharedValue(0);
  const gridViewportPageXSV = useSharedValue(0);
  const gridViewportPageYSV = useSharedValue(0);
  const previewInsideSV = useSharedValue(false);
  const previewDaySV = useSharedValue(-1);
  const previewSlotSV = useSharedValue(-1);
  const previewMinutesSV = useSharedValue<number | null>(null);
  const previewPastSV = useSharedValue(false);
  const previewValidSV = useSharedValue(false);

  const drag = useMemo<DragState>(() => ({
    isDragging: isDraggingSV,
    sessionId: sessionIdSV,
    activeId: activeIdSV,
    originMinutes: originMinutesSV,
    isWaiting: isWaitingSV,
    duration: durationSV,
    startTx: startTxSV,
    startTy: startTySV,
    overlayBaseX: overlayBaseXSV,
    overlayBaseY: overlayBaseYSV,
    overlayWidth: overlayWidthSV,
    overlayHeight: overlayHeightSV,
    floatX: floatXSV,
    floatY: floatYSV,
    floatScale: floatScaleSV,
    floatOpacity: floatOpacitySV,
    liftProgress: liftProgressSV,
    grabOffsetY: grabOffsetYSV,
    startPointerPageX: startPointerPageXSV,
    startPointerPageY: startPointerPageYSV,
    pointerPageX: pointerPageXSV,
    pointerPageY: pointerPageYSV,
    gridViewportPageX: gridViewportPageXSV,
    gridViewportPageY: gridViewportPageYSV,
    previewInside: previewInsideSV,
    previewDay: previewDaySV,
    previewSlot: previewSlotSV,
    previewMinutes: previewMinutesSV,
    previewPast: previewPastSV,
    previewValid: previewValidSV,
    scrollX,
    scrollY,
    viewportWidth: viewportWidthSV,
    viewportHeight: viewportHeightSV,
    maxScrollX: maxScrollXSV,
    maxScrollY: maxScrollYSV,
    dayWidth: dayWidthSV,
    earliest: earliestSV,
    reducedMotion: reducedMotionSV,
    boardOverlayRef,
    gridViewportRef,
  }), [
    isDraggingSV, sessionIdSV, activeIdSV, originMinutesSV, isWaitingSV, durationSV,
    startTxSV, startTySV, overlayBaseXSV, overlayBaseYSV, overlayWidthSV, overlayHeightSV,
    floatXSV, floatYSV, floatScaleSV, floatOpacitySV, liftProgressSV, grabOffsetYSV,
    startPointerPageXSV, startPointerPageYSV, pointerPageXSV, pointerPageYSV,
    gridViewportPageXSV, gridViewportPageYSV, previewInsideSV, previewDaySV, previewSlotSV,
    previewMinutesSV, previewPastSV, previewValidSV, scrollX, scrollY, viewportWidthSV,
    viewportHeightSV, maxScrollXSV, maxScrollYSV, dayWidthSV, earliestSV, reducedMotionSV,
    boardOverlayRef, gridViewportRef,
  ]);

  useEffect(() => {
    viewportWidthSV.set(availableGridWidth);
    viewportHeightSV.set(viewportHeight);
    maxScrollXSV.set(maxScrollX);
    maxScrollYSV.set(maxScrollY);
    dayWidthSV.set(dayWidth);
    earliestSV.set(week.earliest);
    reducedMotionSV.set(reduce);
  }, [
    availableGridWidth, viewportHeight, maxScrollX, maxScrollY, dayWidth, week.earliest, reduce,
    viewportWidthSV, viewportHeightSV, maxScrollXSV, maxScrollYSV, dayWidthSV, earliestSV, reducedMotionSV,
  ]);

  const didInitialScrollRef = useRef(false);
  useEffect(() => {
    if (viewportHeight <= 0 || didInitialScrollRef.current) return;
    didInitialScrollRef.current = true;
    const initialY = computeInitialScrollY(week.now, ARRANGE_SLOT_HEIGHT, viewportHeight);
    scrollY.set(initialY);
    const frame = requestAnimationFrame(() => {
      vScrollRef.current?.scrollTo({ y: initialY, animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [viewportHeight, week.now, scrollY, vScrollRef]);

  const jumpToNow = useCallback(() => {
    const targetY = computeInitialScrollY(week.now, ARRANGE_SLOT_HEIGHT, viewportHeight);
    if (reduce) {
      scrollX.set(0);
      scrollY.set(targetY);
    }
    hScrollRef.current?.scrollTo({ x: 0, animated: !reduce });
    vScrollRef.current?.scrollTo({ y: targetY, animated: !reduce });
  }, [week.now, viewportHeight, reduce, scrollX, scrollY, hScrollRef, vScrollRef]);

  const scrollToDay = useCallback((dayIndex: number) => {
    if (maxScrollX <= 0) return;
    const targetX = Math.max(0, Math.min(maxScrollX, dayIndex * dayWidth));
    if (reduce) scrollX.set(targetX);
    hScrollRef.current?.scrollTo({ x: targetX, animated: !reduce });
  }, [maxScrollX, dayWidth, reduce, scrollX, hScrollRef]);

  const itemsByIdRef = useRef(new Map<string, ArrangeBoardItem>());
  useEffect(() => {
    itemsByIdRef.current = new Map(visible.map((item) => [item.id, item]));
  }, [visible]);

  const latestEndedSessionRef = useRef(0);
  const autoScrollFrame = useFrameCallback((frameInfo) => {
    if (!drag.isDragging.get()) return;
    const dtMs = frameInfo.timeSincePreviousFrame;
    if (dtMs === null || dtMs <= 0) return;
    const dt = Math.min(0.05, dtMs / 1000);
    const pvx = drag.pointerPageX.get() - (drag.gridViewportPageX.get() + ARRANGE_TIME_AXIS_WIDTH);
    const pvy = drag.pointerPageY.get() - drag.gridViewportPageY.get();
    const { vx, vy } = computeEdgeScrollVelocity({
      pointerViewportX: pvx,
      pointerViewportY: pvy,
      viewportWidth: drag.viewportWidth.get(),
      viewportHeight: drag.viewportHeight.get(),
      scrollX: drag.scrollX.get(),
      scrollY: drag.scrollY.get(),
      maxScrollX: drag.maxScrollX.get(),
      maxScrollY: drag.maxScrollY.get(),
    });
    if (vx === 0 && vy === 0) return;
    const nextX = Math.max(0, Math.min(drag.maxScrollX.get(), drag.scrollX.get() + vx * dt));
    const nextY = Math.max(0, Math.min(drag.maxScrollY.get(), drag.scrollY.get() + vy * dt));
    if (nextX !== drag.scrollX.get()) {
      drag.scrollX.set(nextX);
      scrollTo(hScrollRef, nextX, 0, false);
    }
    if (nextY !== drag.scrollY.get()) {
      drag.scrollY.set(nextY);
      scrollTo(vScrollRef, 0, nextY, false);
    }
    updatePreview(drag, drag.pointerPageX.get(), drag.pointerPageY.get());
  }, false);

  useEffect(() => {
    autoScrollFrame.setActive(isDragging);
    return () => {
      autoScrollFrame.setActive(false);
    };
  }, [isDragging, autoScrollFrame]);

  const onActivateDrag = useCallback((itemId: string, sessionId: number) => {
    if (latestEndedSessionRef.current >= sessionId) return;
    const item = itemsByIdRef.current.get(itemId);
    if (!item) return;
    triggerHaptic('lift');
    onSelectId(null);
    const subtitle = [item.detail, formatArrangeDuration(item.duration, locale)].filter(Boolean).join(' · ');
    setDragCard({ item, subtitle, waiting: item.at === undefined });
    setIsDragging(true);
  }, [locale, onSelectId]);

  const onFinishDrag = useCallback((sessionId: number, commitId: string | null, commitMinutes: number | null) => {
    if (sessionId > latestEndedSessionRef.current) latestEndedSessionRef.current = sessionId;
    setIsDragging(false);
    setDragCard(null);
    if (commitId && commitMinutes !== null) {
      triggerHaptic('drop');
      onPlace(commitId, commitMinutes);
    }
  }, [onPlace]);

  const dragCallbacks = useMemo<DragSessionCallbacks>(() => ({
    onActivate: onActivateDrag,
    onFinish: onFinishDrag,
  }), [onActivateDrag, onFinishDrag]);

  const handleToggleSelect = useCallback((id: string) => {
    onSelectId(selectedId === id ? null : id);
  }, [onSelectId, selectedId]);

  const handleColumnTap = useCallback((dayIndex: number, localY: number) => {
    if (applying) return;
    const slotInDay = slotFromTapY(localY, ARRANGE_SLOT_HEIGHT);
    const minutes = dayIndex * DAY_MINUTES + slotInDay * SCHEDULE_STEP;
    if (minutes < week.earliest) return;
    if (selectedId) {
      onPlace(selectedId, minutes);
      onSelectId(null);
      return;
    }
    if (waiting.length > 0) setSlotMinutes(minutes);
  }, [applying, week.earliest, selectedId, onPlace, onSelectId, waiting.length]);

  const handleOpenOverflow = useCallback((
    dayIndex: number,
    startMinutesInDay: number,
    dayItems: readonly (ArrangeBoardItem & { at: number })[],
  ) => {
    const overlapping = dayItems.filter((item) => {
      const start = Math.max(0, Math.min(item.at, DAY_MINUTES - SCHEDULE_STEP));
      const end = Math.min(DAY_MINUTES, start + Math.max(SCHEDULE_STEP, item.duration));
      return start <= startMinutesInDay && end > startMinutesInDay;
    });
    if (!overlapping.length) return;
    setOverflowSlot({
      dayIndex,
      minutes: dayIndex * DAY_MINUTES + startMinutesInDay,
      items: overlapping,
    });
  }, []);

  const onVerticalScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      if (!isDraggingSV.get()) scrollY.set(event.contentOffset.y);
    },
  });

  const onHorizontalScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      if (!isDraggingSV.get()) scrollX.set(event.contentOffset.x);
    },
  });

  const dockScrollGesture = useNativeGesture({ disallowInterruption: true, yieldsToContinuousGestures: true });
  const vScrollGesture = useNativeGesture({ disallowInterruption: true, yieldsToContinuousGestures: true });
  const hScrollGesture = useNativeGesture({ disallowInterruption: true, yieldsToContinuousGestures: true, simultaneousWith: vScrollGesture });

  const headerSyncStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -scrollX.get() }],
  }));

  const hoverHeaderStyle = useAnimatedStyle(() => {
    const show = isDraggingSV.get() && previewInsideSV.get() && previewDaySV.get() >= 0;
    return {
      opacity: show ? 1 : 0,
      transform: [{ translateX: Math.max(0, previewDaySV.get()) * dayWidthSV.get() }],
    };
  });

  const hoverColumnStyle = useAnimatedStyle(() => {
    const show = isDraggingSV.get() && previewInsideSV.get() && previewDaySV.get() >= 0;
    return {
      opacity: show ? 1 : 0,
      transform: [{ translateX: Math.max(0, previewDaySV.get()) * dayWidthSV.get() }],
    };
  });

  const snapGhostStyle = useAnimatedStyle(() => {
    const show = isDraggingSV.get() && previewInsideSV.get() && previewDaySV.get() >= 0 && previewSlotSV.get() >= 0;
    return {
      opacity: show ? 1 : 0,
      transform: [
        { translateX: Math.max(0, previewDaySV.get()) * dayWidthSV.get() },
        { translateY: Math.max(0, previewSlotSV.get()) * ARRANGE_SLOT_HEIGHT },
      ],
    };
  });

  const snapValidOpacityStyle = useAnimatedStyle(() => ({
    opacity: previewPastSV.get() ? 0 : 1,
  }));

  const snapPastOpacityStyle = useAnimatedStyle(() => ({
    opacity: previewPastSV.get() ? 1 : 0,
  }));

  const overlayCardStyle = useAnimatedStyle(() => {
    const active = floatOpacitySV.get() > 0;
    const liftY = isWaitingSV.get() ? liftProgressSV.get() * ARRANGE_WAITING_DRAG_LIFT_Y : 0;
    return {
      opacity: floatOpacitySV.get(),
      width: overlayWidthSV.get(),
      height: overlayHeightSV.get(),
      transform: [
        { translateX: floatXSV.get() },
        { translateY: floatYSV.get() - liftY },
        { scale: active ? floatScaleSV.get() : 1 },
      ],
    };
  });

  const handleBoardLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0) setBoardWidth(nextWidth);
  }, []);

  const handleGridViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (height > 0) setViewportHeight(height);
    if (width > ARRANGE_TIME_AXIS_WIDTH) viewportWidthSV.set(width - ARRANGE_TIME_AXIS_WIDTH);
  }, [viewportWidthSV]);

  const ghostHeight = dragCard
    ? Math.max(ARRANGE_SLOT_HEIGHT - 2, (Math.max(SCHEDULE_STEP, dragCard.item.duration) / SCHEDULE_STEP) * ARRANGE_SLOT_HEIGHT - 2)
    : ARRANGE_SLOT_HEIGHT - 2;

  return (
    <View
      ref={boardOverlayRef}
      collapsable={false}
      style={{ paddingBottom: Math.max(8, bottomInset) }}
      className="relative flex-1 gap-2 px-4 pt-1"
    >
      {/* Top bar: title, task count, Now button, Manual/Auto mode */}
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-2">
          <Text size="md" className="font-semibold text-foreground">{t('arrange.title')}</Text>
          <Tag>{t('arrange.board.tasks', { count: visible.length })}</Tag>
        </View>
        <View className="flex-row items-center gap-2">
          <Button size="sm" variant="outline" onPress={jumpToNow}>{t('arrange.now')}</Button>
          <Tabs value={mode} onValueChange={(value) => onModeChange(value === 'auto' ? 'auto' : 'manual')} variant="segment">
            <TabsList>
              <TabsTrigger value="manual">{t('arrange.board.manual')}</TabsTrigger>
              <TabsTrigger value="auto">{t('arrange.board.auto')}</TabsTrigger>
            </TabsList>
          </Tabs>
        </View>
      </View>

      <Text size="xs" className="text-muted">{note}</Text>

      {agents.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} className="grow-0" contentContainerClassName="flex-row items-center gap-1.5 py-0.5">
          <Button size="sm" variant={activeFilter === ALL_AGENTS ? 'primary' : 'outline'} onPress={() => setAgentFilter(ALL_AGENTS)}>
            {t('usage.allAgents')}
          </Button>
          {agents.map((agent) => (
            <Button key={agent} size="sm" variant={activeFilter === agent ? 'primary' : 'outline'} onPress={() => setAgentFilter(agent)}>
              {agent}
            </Button>
          ))}
        </ScrollView>
      ) : null}

      {selectedItem ? (
        <Notice status="accent" title={t('arrange.selecting', { title: selectedItem.title })}>
          <View className="flex-row">
            <Button size="sm" variant="outline" onPress={() => onSelectId(null)}>{t('common.cancel')}</Button>
          </View>
        </Notice>
      ) : null}

      {/* Persistent collapsible horizontal "To schedule" dock */}
      <View className="gap-1.5 rounded-2xl border border-border bg-surface px-3 py-2">
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <Text size="xs" className="font-semibold uppercase tracking-wide text-muted">{t('arrange.board.toSchedule')}</Text>
            <Text size="xs" className="tabular-nums text-muted">{waiting.length}</Text>
            {waiting.length > 0 && !waitingCollapsed ? (
              <Text size="xs" numberOfLines={1} className="min-w-0 flex-1 text-[11px] text-muted">{`· ${t('arrange.dragHint')}`}</Text>
            ) : null}
          </View>
          {waiting.length > 0 ? (
            <Button
              size="icon"
              variant="ghost"
              className="-my-1 size-7"
              accessibilityLabel={waitingCollapsed ? t('arrange.expandWaiting') : t('arrange.collapseWaiting')}
              icon={iconSource(waitingCollapsed ? 'chevron-down' : 'chevron-up')}
              onPress={() => setWaitingCollapsed((value) => !value)}
            />
          ) : null}
        </View>
        {waiting.length === 0 ? (
          <Text size="xs" className="text-muted">{t('arrange.board.allScheduled')}</Text>
        ) : waitingCollapsed ? null : (
          <GestureDetector gesture={dockScrollGesture}>
            <Animated.ScrollView
              horizontal
              scrollEnabled={!isDragging}
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="flex-row items-center gap-2 py-0.5"
            >
              {waiting.map((item) => (
                <DraggableWaitingCard
                  key={item.id}
                  item={item}
                  subtitle={[item.detail, formatArrangeDuration(item.duration, locale)].filter(Boolean).join(' · ')}
                  selected={selectedId === item.id}
                  disabled={applying}
                  drag={drag}
                  callbacks={dragCallbacks}
                  onSelect={handleToggleSelect}
                  onInspect={setInspectItem}
                />
              ))}
            </Animated.ScrollView>
          </GestureDetector>
        )}
      </View>

      {/* Full-height 7-day calendar board */}
      <View className="relative flex-1 overflow-hidden rounded-2xl border border-border bg-background" onLayout={handleBoardLayout}>
        <DragStatusPill drag={drag} week={week} />

        {/* Sticky synced day header */}
        <View style={{ height: ARRANGE_HEADER_HEIGHT }} className="flex-row border-b border-border bg-surface/40">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('arrange.now')}
            onPress={jumpToNow}
            style={{ width: ARRANGE_TIME_AXIS_WIDTH }}
            className="items-center justify-center border-r border-border bg-surface/60 active:bg-surface"
          >
            <Icon name="time-outline" size={14} className="text-primary" />
          </Pressable>
          <View className="flex-1 overflow-hidden">
            <Animated.View style={[{ width: totalGridWidth, height: ARRANGE_HEADER_HEIGHT, flexDirection: 'row' }, headerSyncStyle]}>
              <Animated.View
                pointerEvents="none"
                style={[{ width: dayWidth }, hoverHeaderStyle]}
                className="absolute top-0 bottom-0 left-0 bg-primary/10"
              />
              {week.days.map((day, dayIndex) => {
                const isToday = dayIndex === 0;
                const count = daysItems[dayIndex]?.length ?? 0;
                return (
                  <Pressable
                    key={`${dayIndex}-${day.date}`}
                    accessibilityRole="button"
                    accessibilityLabel={`${day.name} ${day.date}`}
                    onPress={() => scrollToDay(dayIndex)}
                    style={{ width: dayWidth }}
                    className={`items-center justify-center px-1 ${dayIndex < ARRANGE_DAYS - 1 ? 'border-r border-border' : ''} ${isToday ? 'bg-primary/5' : ''}`}
                  >
                    <View className="flex-row items-center gap-1">
                      <Text size="xs" numberOfLines={1} className={`font-medium ${isToday ? 'text-primary' : 'text-muted'}`}>{day.name}</Text>
                      {count > 0 ? <View className="size-1.5 rounded-full bg-primary" /> : null}
                    </View>
                    <Text size="sm" className={`font-semibold tabular-nums ${isToday ? 'text-primary' : 'text-foreground'}`}>{day.date}</Text>
                  </Pressable>
                );
              })}
            </Animated.View>
          </View>
        </View>

        {/* Scrollable dual-axis time grid */}
        <View ref={gridViewportRef} collapsable={false} className="flex-1 overflow-hidden" onLayout={handleGridViewportLayout}>
          <GestureDetector gesture={vScrollGesture}>
            <Animated.ScrollView
              ref={vScrollRef}
              scrollEnabled={!isDragging}
              showsVerticalScrollIndicator
              scrollEventThrottle={16}
              onScroll={onVerticalScroll}
              className="flex-1"
            >
              <View style={{ height: GRID_HEIGHT }} className="flex-row">
                {/* Sticky-left time axis */}
                <View style={{ width: ARRANGE_TIME_AXIS_WIDTH }} className="border-r border-border bg-surface/50">
                  {HOURS.map((hour) => (
                    <View key={hour} style={{ height: ARRANGE_SLOT_HEIGHT * 2 }} className="justify-start border-b border-border px-1 pt-0.5">
                      <Text size="xs" className="text-right text-[10px] tabular-nums text-muted">{`${pad2(hour)}:00`}</Text>
                    </View>
                  ))}
                </View>

                {/* Horizontal 7-day canvas */}
                <GestureDetector gesture={hScrollGesture}>
                  <Animated.ScrollView
                    ref={hScrollRef}
                    horizontal
                    scrollEnabled={!isDragging}
                    showsHorizontalScrollIndicator={false}
                    scrollEventThrottle={16}
                    onScroll={onHorizontalScroll}
                    className="flex-1"
                  >
                    <View style={{ width: totalGridWidth, height: GRID_HEIGHT }} className="relative flex-row">
                      {/* Full-canvas hour & half-hour grid lines */}
                      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
                        {HOURS.map((hour) => (
                          <View key={hour} style={{ height: ARRANGE_SLOT_HEIGHT * 2 }}>
                            <View style={{ height: ARRANGE_SLOT_HEIGHT }} className="border-b border-border/40" />
                            <View style={{ height: ARRANGE_SLOT_HEIGHT }} className="border-b border-border" />
                          </View>
                        ))}
                      </View>

                      {/* Hovered day column highlight */}
                      <Animated.View
                        pointerEvents="none"
                        style={[{ width: dayWidth, height: GRID_HEIGHT }, hoverColumnStyle]}
                        className="absolute top-0 left-0 bg-primary/5"
                      />

                      {/* Magnetic snapped drop ghost */}
                      <Animated.View
                        pointerEvents="none"
                        style={[{ width: dayWidth, height: ghostHeight, top: 1 }, snapGhostStyle]}
                        className="absolute left-0 z-30 px-0.5"
                      >
                        <Animated.View
                          style={[StyleSheet.absoluteFill, snapValidOpacityStyle]}
                          className="mx-0.5 rounded-md border-2 border-dashed border-primary bg-primary/20"
                        />
                        <Animated.View
                          style={[StyleSheet.absoluteFill, snapPastOpacityStyle]}
                          className="mx-0.5 rounded-md border-2 border-dashed border-destructive bg-destructive/15"
                        />
                      </Animated.View>

                      {week.days.map((_, dayIndex) => (
                        <DayColumn
                          key={dayIndex}
                          dayIndex={dayIndex}
                          dayWidth={dayWidth}
                          dayItems={daysItems[dayIndex] ?? []}
                          earliest={week.earliest}
                          nowMinutes={week.now}
                          selectedId={selectedId}
                          disabled={applying}
                          drag={drag}
                          callbacks={dragCallbacks}
                          onTapColumn={handleColumnTap}
                          onInspect={setInspectItem}
                          onOpenOverflow={handleOpenOverflow}
                        />
                      ))}
                    </View>
                  </Animated.ScrollView>
                </GestureDetector>
              </View>
            </Animated.ScrollView>
          </GestureDetector>
        </View>
      </View>

      {/* Pre-shadowed floating drag card (animates only transform & opacity) */}
      <Animated.View
        pointerEvents="none"
        style={overlayCardStyle}
        className="absolute top-0 left-0 z-50 overflow-hidden rounded-xl border border-primary bg-background shadow-lg"
      >
        {dragCard ? (
          <View className="h-full flex-row items-center">
            <View className="h-full w-1 bg-primary" />
            <View className="min-w-0 flex-1 justify-center gap-0.5 px-2 py-1">
              <Text size="xs" numberOfLines={dragCard.waiting ? 1 : 2} className="font-semibold text-foreground">
                {dragCard.item.title}
              </Text>
              <Text size="xs" numberOfLines={1} className="text-[11px] text-muted">
                {dragCard.subtitle}
              </Text>
            </View>
          </View>
        ) : null}
      </Animated.View>

      {/* Entry details, duration & rescheduling dialog */}
      <Dialog
        isOpen={inspectItem !== null}
        onClose={() => setInspectItem(null)}
        title={inspectItem?.title ?? ''}
        description={inspectItem
          ? [
            inspectItem.detail,
            inspectItem.agent,
            inspectItem.at !== undefined ? formatArrangeSlot(week, inspectItem.at) : t('arrange.board.notScheduled'),
          ].filter(Boolean).join(' · ')
          : undefined}
        actions={<Button size="sm" variant="ghost" onPress={() => setInspectItem(null)}>{t('common.close')}</Button>}
      >
        {inspectItem ? (
          <View className="gap-4">
            <Text size="xs" className="text-muted">
              {inspectItem.locked
                ? t('arrange.board.hintLocked')
                : inspectItem.at !== undefined
                  ? t('arrange.board.hintMove')
                  : t('arrange.board.hintPlace')}
            </Text>
            <View className="gap-1.5">
              <Text size="xs" className="font-medium text-muted">{t('arrange.duration')}</Text>
              <ChoiceChips
                label={t('arrange.duration')}
                value={String(inspectItem.duration)}
                options={durationOptions}
                onChange={(value) => {
                  const nextDuration = Number(value);
                  onDurationChange(inspectItem.entry, nextDuration);
                  setInspectItem({ ...inspectItem, duration: nextDuration });
                }}
              />
            </View>
            <View className="gap-2">
              {onOpenDetail && !inspectItem.draft ? (
                <Button
                  size="sm"
                  variant="primary"
                  startIcon={iconSource('create-outline')}
                  onPress={() => {
                    const target = inspectItem.entry;
                    setInspectItem(null);
                    onOpenDetail(target);
                  }}
                >
                  {t('arrange.detail.edit')}
                </Button>
              ) : null}
              {!inspectItem.locked ? (
                <Button
                  size="sm"
                  variant="secondary"
                  startIcon={iconSource('calendar-outline')}
                  onPress={() => {
                    onSelectId(inspectItem.id);
                    setInspectItem(null);
                  }}
                >
                  {t('arrange.pickOnGrid')}
                </Button>
              ) : null}
              {!inspectItem.locked && !inspectItem.draft ? (
                <Button
                  size="sm"
                  variant="outline"
                  startIcon={iconSource('time-outline')}
                  onPress={() => {
                    const target = inspectItem.entry;
                    setInspectItem(null);
                    onPickExactTime(target);
                  }}
                >
                  {t('arrange.pickExactTime')}
                </Button>
              ) : null}
              {inspectItem.entry.kind === 'conversation' && !inspectItem.entry.interrupted && !inspectItem.draft ? (
                <Button
                  size="sm"
                  variant="secondary"
                  startIcon={iconSource('play-circle-outline')}
                  onPress={() => {
                    const target = inspectItem.entry;
                    setInspectItem(null);
                    onSendNow(target);
                  }}
                >
                  {t('schedule.sendNow')}
                </Button>
              ) : null}
              {inspectItem.entry.conversation ? (
                <Button
                  size="sm"
                  variant="outline"
                  startIcon={iconSource('open-outline')}
                  onPress={() => {
                    const target = inspectItem.entry;
                    setInspectItem(null);
                    onOpen(target);
                  }}
                >
                  {t('arrange.open')}
                </Button>
              ) : null}
              {!inspectItem.draft && (inspectItem.entry.kind === 'conversation' || inspectItem.entry.kind === 'legacy') ? (
                <Button
                  size="sm"
                  variant="ghost"
                  startIcon={iconSource('close')}
                  onPress={() => {
                    const target = inspectItem.entry;
                    setInspectItem(null);
                    onCancel(target);
                  }}
                >
                  {t('schedule.cancel')}
                </Button>
              ) : null}
            </View>
          </View>
        ) : null}
      </Dialog>

      {/* Pick a waiting task to place into the tapped slot */}
      <Dialog
        isOpen={slotMinutes !== null}
        onClose={() => setSlotMinutes(null)}
        title={slotMinutes !== null ? t('arrange.slotPickerTitle', { place: formatArrangeSlot(week, slotMinutes) }) : ''}
        actions={<Button size="sm" variant="ghost" onPress={() => setSlotMinutes(null)}>{t('common.cancel')}</Button>}
      >
        <View className="gap-2">
          {waiting.map((item) => (
            <Button
              key={item.id}
              variant="outline"
              size="sm"
              onPress={() => {
                const targetMinutes = slotMinutes;
                setSlotMinutes(null);
                if (targetMinutes !== null) onPlace(item.id, targetMinutes);
              }}
            >
              {item.title}
            </Button>
          ))}
        </View>
      </Dialog>

      {/* List all overlapping tasks when an overflow "+N more" badge is tapped */}
      <Dialog
        isOpen={overflowSlot !== null}
        onClose={() => setOverflowSlot(null)}
        title={overflowSlot
          ? t('arrange.overflowTitle', {
            place: formatArrangeSlot(week, overflowSlot.minutes),
            count: overflowSlot.items.length,
          })
          : ''}
        actions={<Button size="sm" variant="ghost" onPress={() => setOverflowSlot(null)}>{t('common.close')}</Button>}
      >
        <View className="gap-2">
          {overflowSlot?.items.map((item) => (
            <Button
              key={item.id}
              variant="outline"
              size="sm"
              onPress={() => {
                setOverflowSlot(null);
                setInspectItem(item);
              }}
            >
              {item.title}
            </Button>
          ))}
        </View>
      </Dialog>
    </View>
  );
}
