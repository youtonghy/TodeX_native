import type { ConversationRuntime } from '@todex/protocol/conversationRuntime';
import * as Haptics from 'expo-haptics';
import { useEffect } from 'react';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { Modal, Platform, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useT } from '../../i18n';
import { useStore } from '../../session/store';
import { CHAT_MIN_WIDTH, WORKBENCH_MIN_WIDTH, fitWorkbenchWidth, workbenchLayout } from '../../session/workbenchLayout';
import { SafeAreaView } from '../safe-area-view';
import { WorkbenchPanel, type WorkbenchTarget } from './workbench-panel';

const SLIDE = { duration: 260, easing: Easing.bezier(0.22, 1, 0.36, 1) };
/** Dragging this far past the minimum width collapses the workbench (the desktop's collapsible aside). */
const COLLAPSE_OVERSHOOT = 64;

function tick() {
  void Haptics.selectionAsync().catch(() => {
    // Devices without haptics just do not tick.
  });
}

function collapse() {
  tick();
  workbenchLayout.setCollapsed(true);
}

function commitWidth(width: number) {
  workbenchLayout.setWidth(width);
}

/** Whether the wide workbench is shown beside a row `available` points wide. */
export function useWorkbenchOpen(available: number): boolean {
  const layout = useStore(workbenchLayout.state);
  return !layout.collapsed && fitWorkbenchWidth(layout.width, available) > 0;
}

/**
 * The wide layout's workbench column: slides open and closed, and its left
 * edge drags to resize it between `WORKBENCH_MIN_WIDTH` and what leaves the
 * chat `CHAT_MIN_WIDTH`; dragging well past the minimum collapses it.
 * `available` is the width of the row it shares with the chat.
 */
export function WorkbenchColumn({ target, runtime, available }: {
  target: WorkbenchTarget;
  runtime: ConversationRuntime | null;
  available: number;
}) {
  const t = useT();
  const layout = useStore(workbenchLayout.state);
  const fitted = fitWorkbenchWidth(layout.width, available);
  const open = !layout.collapsed && fitted > 0;

  const width = useSharedValue(fitted || WORKBENCH_MIN_WIDTH);
  const shown = useSharedValue(open ? 1 : 0);
  const max = useSharedValue(Math.max(WORKBENCH_MIN_WIDTH, available - CHAT_MIN_WIDTH));
  const start = useSharedValue(0);
  const dragging = useSharedValue(false);

  useEffect(() => {
    max.set(Math.max(WORKBENCH_MIN_WIDTH, available - CHAT_MIN_WIDTH));
    if (!dragging.get() && fitted) width.set(fitted);
  }, [available, fitted, max, width, dragging]);
  useEffect(() => {
    shown.set(withTiming(open ? 1 : 0, SLIDE));
  }, [open, shown]);

  const pan = usePanGesture({
    hitSlop: { left: 8, right: 8 },
    onBegin: () => {
      start.set(width.get());
      dragging.set(true);
    },
    onActivate: () => {
      scheduleOnRN(tick);
    },
    onUpdate: (event) => {
      // The handle is the column's left edge: dragging left widens it.
      width.set(Math.min(max.get(), Math.max(WORKBENCH_MIN_WIDTH, start.get() - event.translationX)));
    },
    onDeactivate: (event) => {
      dragging.set(false);
      if (start.get() - event.translationX < WORKBENCH_MIN_WIDTH - COLLAPSE_OVERSHOOT) scheduleOnRN(collapse);
      else scheduleOnRN(commitWidth, width.get());
    },
    onFinalize: () => {
      dragging.set(false);
    },
  });

  const column = useAnimatedStyle(() => ({ width: shown.get() * width.get() }));
  // The content keeps its full width while the column slides, so it does not reflow.
  const content = useAnimatedStyle(() => ({ width: width.get() }));

  return (
    <>
      {open ? (
        <GestureDetector gesture={pan}>
          <View
            className="w-3 items-center justify-center border-l border-border bg-background"
            accessibilityRole="adjustable"
            accessibilityLabel={t('workbench.resize')}
            accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
            onAccessibilityAction={(event) => {
              const step = event.nativeEvent.actionName === 'increment' ? 40 : -40;
              workbenchLayout.setWidth(fitWorkbenchWidth(fitted + step, available) || fitted);
            }}
          >
            <View className="h-10 w-1 rounded-full bg-border" />
          </View>
        </GestureDetector>
      ) : null}
      {/* Kept mounted while collapsed so terminals and scroll positions survive. */}
      <Animated.View
        style={column}
        className="overflow-hidden"
        pointerEvents={open ? 'auto' : 'none'}
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      >
        <Animated.View style={content} className="flex-1">
          <SafeAreaView edges={['bottom', 'right']} className="flex-1 bg-background">
            <WorkbenchPanel target={target} runtime={runtime} onClose={() => workbenchLayout.setCollapsed(true)} shown={open} />
          </SafeAreaView>
        </Animated.View>
      </Animated.View>
    </>
  );
}

/** The phone's workbench: the same panel over the whole screen. */
export function WorkbenchSheet({ target, runtime, visible, onClose }: {
  target: WorkbenchTarget;
  runtime: ConversationRuntime | null;
  visible: boolean;
  onClose: () => void;
}) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      onRequestClose={onClose}
    >
      {/* A Modal is its own native window: mount its panel only while open so closed phone sheets keep no side chats, WebViews or listeners alive; fast reopen uses `runtimeCache` and `workbenchCache`. */}
      {visible ? (
        <GestureHandlerRootView style={{ flex: 1 }}>
          <BottomSheetModalProvider>
            <SafeAreaView edges={['top', 'bottom', 'left', 'right']} className="flex-1 bg-background">
              <WorkbenchPanel target={target} runtime={runtime} onClose={onClose} onLeave={onClose} closeIcon="close" shown={visible} />
            </SafeAreaView>
          </BottomSheetModalProvider>
        </GestureHandlerRootView>
      ) : null}
    </Modal>
  );
}
