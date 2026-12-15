import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { findNodeHandle, Keyboard, Platform, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { KeyboardController, KeyboardControllerNative, useKeyboardHandler, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

export type UseTerminalKeyboardOptions = {
  /** Only the currently visible terminal tab listens to keyboard movement. */
  visible: boolean;
  /** Hide the keybar while the soft keyboard is closed (native only). */
  autoHide: boolean;
  /** Blurs the WebView textarea so Android/iOS both release keyboard focus cleanly. */
  onBlurTerminal?: () => void;
};

/**
 * UI-thread keyboard tracking for `TerminalPane`.
 *
 * Avoids `KeyboardAvoidingView` / `useKeyboardState`:
 * - `useKeyboardState` commits React state on `keyboardWillShow`, which triggers
 *   Reanimated 4's commit-pausing race on iOS New Architecture and drops frames.
 * - `KeyboardAvoidingView`'s `automaticOffset` caches `viewPositionInWindow` on
 *   initial layout, which can mis-measure inside a sliding `Modal` (`WorkbenchSheet`)
 *   or hidden tab and leave the keybar under the keyboard or with an extra gap.
 * - `terminalViewportStyle` updates `paddingBottom` only at `onStart`/`onEnd` so
 *   xterm does one clean refit per transition instead of resizing every frame.
 */
export function useTerminalKeyboard({ visible, autoHide, onBlurTerminal }: UseTerminalKeyboardOptions) {
  const isWeb = Platform.OS === 'web';
  const autoHidden = !isWeb && autoHide;
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();

  const paneRef = useRef<ComponentRef<typeof View>>(null);
  const visibleRef = useRef(visible);
  useLayoutEffect(() => {
    visibleRef.current = visible;
  });

  const [keyboardOpen, setKeyboardOpen] = useState(false);

  const { height: ctxHeight, progress: ctxProgress } = useReanimatedKeyboardAnimation();

  const enabledSV = useSharedValue(visible && !isWeb);
  const autoHiddenSV = useSharedValue(autoHidden);
  const bottomGapSV = useSharedValue(insets.bottom);
  const keybarHeightSV = useSharedValue(0);
  const keyboardHeightSV = useSharedValue(0);
  const keyboardProgressSV = useSharedValue(0);
  const terminalPaddingSV = useSharedValue(0);

  const measureBottomGap = useCallback(() => {
    if (isWeb || !visibleRef.current) return;
    const apply = (y: number, h: number) => {
      if (h > 0 && y >= 0 && y + h <= windowHeight + 2) {
        const gap = windowHeight - (y + h);
        if (gap >= 0 && gap < windowHeight * 0.5) {
          bottomGapSV.set(gap);
        }
      }
    };
    if (Platform.OS === 'ios') {
      // `measureInWindow` inside a `Modal` is relative to the modal's own root, so an
      // iPad page sheet's top offset would count as extra room below the pane.
      const tag = findNodeHandle(paneRef.current);
      if (tag == null) return;
      KeyboardControllerNative.viewPositionInWindow(tag)
        .then(({ y, height }) => apply(y, height))
        // The view is not in the window (yet); the next layout or keyboard event measures again.
        .catch(() => undefined);
      return;
    }
    paneRef.current?.measureInWindow((_x, y, _w, h) => apply(y, h));
  }, [bottomGapSV, isWeb, windowHeight]);

  useEffect(() => {
    bottomGapSV.set(insets.bottom);
    measureBottomGap();
  }, [bottomGapSV, insets.bottom, measureBottomGap]);

  useEffect(() => {
    enabledSV.set(visible && !isWeb);
    autoHiddenSV.set(autoHidden);

    if (isWeb || !visible) {
      keyboardHeightSV.set(0);
      keyboardProgressSV.set(0);
      terminalPaddingSV.set(0);
      return;
    }

    const currentHeight = Math.max(0, -ctxHeight.get());
    const currentProgress = ctxProgress.get();
    keyboardHeightSV.set(currentHeight);
    keyboardProgressSV.set(currentProgress);
    const offset = Math.max(0, currentHeight - bottomGapSV.get());
    terminalPaddingSV.set(autoHidden ? (offset > 0 ? offset + keybarHeightSV.get() : 0) : offset);

    const raf = requestAnimationFrame(() => {
      setKeyboardOpen(currentHeight > 0 || KeyboardController.isVisible());
      measureBottomGap();
    });
    // Re-measure after sheet/stack slide transitions finish so Modal coordinates are settled.
    const settleTimer = setTimeout(measureBottomGap, 350);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(settleTimer);
    };
  }, [
    autoHidden,
    autoHiddenSV,
    bottomGapSV,
    ctxHeight,
    ctxProgress,
    enabledSV,
    isWeb,
    keybarHeightSV,
    keyboardHeightSV,
    keyboardProgressSV,
    measureBottomGap,
    terminalPaddingSV,
    visible,
  ]);

  const applyKeyboardEndState = useCallback((isOpen: boolean) => {
    setKeyboardOpen(isOpen);
  }, []);

  useKeyboardHandler({
    onStart: (e) => {
      'worklet';
      if (!enabledSV.get()) return;
      if (e.height > 0) {
        scheduleOnRN(measureBottomGap);
      }
      const gap = bottomGapSV.get();
      const targetOffset = Math.max(0, e.height - gap);
      if (autoHiddenSV.get()) {
        terminalPaddingSV.set(targetOffset > 0 ? targetOffset + keybarHeightSV.get() : 0);
      } else {
        terminalPaddingSV.set(targetOffset);
      }
    },
    onMove: (e) => {
      'worklet';
      if (!enabledSV.get()) return;
      keyboardHeightSV.set(e.height);
      keyboardProgressSV.set(e.progress);
    },
    onInteractive: (e) => {
      'worklet';
      if (!enabledSV.get()) return;
      keyboardHeightSV.set(e.height);
      keyboardProgressSV.set(e.progress);
    },
    onEnd: (e) => {
      'worklet';
      if (!enabledSV.get()) return;
      keyboardHeightSV.set(e.height);
      keyboardProgressSV.set(e.progress);
      const gap = bottomGapSV.get();
      const finalOffset = Math.max(0, e.height - gap);
      if (autoHiddenSV.get()) {
        terminalPaddingSV.set(finalOffset > 0 ? finalOffset + keybarHeightSV.get() : 0);
      } else {
        terminalPaddingSV.set(finalOffset);
      }
      scheduleOnRN(applyKeyboardEndState, e.height > 0);
    },
  }, [applyKeyboardEndState, measureBottomGap]);

  const onPaneLayout = useCallback(() => {
    measureBottomGap();
  }, [measureBottomGap]);

  const onKeybarLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    if (height <= 0) return;
    keybarHeightSV.set(height);
    if (autoHidden && visibleRef.current) {
      const offset = Math.max(0, keyboardHeightSV.get() - bottomGapSV.get());
      terminalPaddingSV.set(offset > 0 ? offset + height : 0);
    }
  }, [autoHidden, bottomGapSV, keybarHeightSV, keyboardHeightSV, terminalPaddingSV]);

  const terminalViewportStyle = useAnimatedStyle(() => {
    if (isWeb) return {};
    return { paddingBottom: terminalPaddingSV.get() };
  }, [isWeb]);

  const keybarContainerStyle = useAnimatedStyle(() => {
    if (isWeb) return {};
    const height = keyboardHeightSV.get();
    const gap = bottomGapSV.get();
    if (autoHiddenSV.get()) {
      const hiddenShift = Math.max(keybarHeightSV.get(), 48);
      const progress = keyboardProgressSV.get();
      const extraHide = Math.max(0, hiddenShift - gap);
      const translateY = Math.min(hiddenShift, gap - height + (1 - progress) * extraHide);
      const opacity = height === 0 && progress === 0 ? 0 : Math.min(1, progress * 3);
      return {
        position: 'absolute' as const,
        left: 0,
        right: 0,
        bottom: 0,
        opacity,
        transform: [{ translateY }],
      };
    }
    const offset = Math.max(0, height - gap);
    return {
      transform: [{ translateY: -offset }],
    };
  }, [isWeb]);

  const dismissKeyboard = useCallback(() => {
    onBlurTerminal?.();
    void KeyboardController.dismiss();
    Keyboard.dismiss();
  }, [onBlurTerminal]);

  const activeKeyboardOpen = !isWeb && visible && keyboardOpen;

  return {
    paneRef,
    onPaneLayout,
    onKeybarLayout,
    terminalViewportStyle,
    keybarContainerStyle,
    keybarPointerEvents: autoHidden && !activeKeyboardOpen ? ('none' as const) : ('auto' as const),
    keyboardOpen: activeKeyboardOpen,
    dismissKeyboard,
  };
}
