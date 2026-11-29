import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useT } from '../i18n';
import { useReducedMotionPreference } from '@todex/beui/beui/hooks/use-reduced-motion';
import { Overlay } from '@todex/beui/beui/primitives/overlay';
import { motion } from '@todex/beui/beui/styles/motion';
import { Heading, Text } from './text';

/**
 * A centred dialog over a dimmed window, in beUI's surface style: title,
 * description, optional body (an input, an error) and the actions in its
 * footer. It rises and fades in with beUI's layout spring and folds back out;
 * tapping the scrim or the Android back button closes it through `onClose`.
 * It sits in its own window (beUI's Overlay), so it also shows above native
 * page sheets. It stays inside the safe area and above the keyboard; when it
 * does not fit (a tall form with the keyboard up on an iPhone 13 mini), its
 * body scrolls between the fixed title and actions. The body spans the
 * panel's padding and pads its content instead, so a child that needs the
 * width (a native picker) can bleed into it with `-mx-5`.
 */
export function Dialog({ isOpen, onClose, title, description, children, actions }: {
  isOpen: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  actions: ReactNode;
}) {
  const t = useT();
  const insets = useSafeAreaInsets();
  const reduce = useReducedMotionPreference();
  // Stays mounted through the exit, then unmounts.
  const [present, setPresent] = useState(isOpen);
  if (isOpen && !present) setPresent(true);
  const progress = useSharedValue(0);

  useEffect(() => {
    if (!present) return;
    if (isOpen) {
      progress.set(reduce ? withTiming(1, motion.fade) : withSpring(1, motion.layout));
      return;
    }
    progress.set(withTiming(0, motion.exit, (finished) => {
      if (finished) scheduleOnRN(setPresent, false);
    }));
  }, [isOpen, present, progress, reduce]);

  const scrim = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const panel = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: reduce ? [] : [{ translateY: (1 - progress.get()) * 12 }, { scale: 0.96 + 0.04 * progress.get() }],
  }));

  if (!present) return null;
  return (
    <Overlay visible onRequestClose={onClose}>
      <Animated.View style={[StyleSheet.absoluteFill, scrim]} className="bg-black/30">
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('common.close')} />
      </Animated.View>
      <KeyboardAvoidingView
        behavior="padding"
        style={[styles.center, { paddingTop: Math.max(20, insets.top + 8), paddingBottom: Math.max(20, insets.bottom + 8) }]}
        pointerEvents="box-none"
      >
        <Animated.View
          style={[styles.panel, panel]}
          accessibilityViewIsModal
          className="w-full max-w-md gap-4 rounded-3xl border border-border bg-background p-5 shadow-lg"
        >
          <Heading size="md">{title}</Heading>
          {description || children ? (
            <ScrollView style={styles.body} contentContainerClassName="gap-3 px-5" keyboardShouldPersistTaps="handled">
              {description ? <Text size="sm" className="text-muted">{description}</Text> : null}
              {children}
            </ScrollView>
          ) : null}
          <View className="flex-row flex-wrap justify-end gap-2">{actions}</View>
        </Animated.View>
      </KeyboardAvoidingView>
    </Overlay>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  panel: { maxHeight: '100%' },
  // The panel's p-5, which the body's content pads again.
  body: { flexGrow: 0, flexShrink: 1, marginHorizontal: -20 },
});
