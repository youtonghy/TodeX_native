import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { useAnimatedStyle, withSpring } from 'react-native-reanimated';
import { useReducedMotionPreference } from '@todex/beui/beui/hooks/use-reduced-motion';
import { Disclosure } from '@todex/beui/beui/primitives/disclosure';
import { motion } from '@todex/beui/beui/styles/motion';
import { Icon } from './icon';

/**
 * A bordered surface whose header unfolds its content with beUI's Disclosure
 * (height and fade on the layout spring), a chevron turning with it. Open
 * state is its own; items start folded unless `defaultOpen`.
 */
export function Collapsible({ header, children, className, defaultOpen = false }: { header: ReactNode; children: ReactNode; className?: string; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const reduce = useReducedMotionPreference();
  const chevron = useAnimatedStyle(() => ({
    transform: [{ rotate: reduce ? (open ? '180deg' : '0deg') : withSpring(open ? '180deg' : '0deg', motion.layout) }],
  }), [open, reduce]);
  return (
    <View className={`rounded-2xl border border-border bg-surface px-3 ${className ?? ''}`}>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        className="flex-row items-center gap-2 py-2.5"
      >
        <View className="min-w-0 flex-1">{header}</View>
        <Animated.View style={chevron}>
          <Icon name="chevron-down" size={16} className="text-muted" />
        </Animated.View>
      </Pressable>
      <Disclosure open={open} reduce={reduce}>
        {children}
      </Disclosure>
    </View>
  );
}
