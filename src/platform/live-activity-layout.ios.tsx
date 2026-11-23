import { HStack, Image, Spacer, Text, VStack } from '@expo/ui/swift-ui';
import type { ComponentProps } from 'react';
import { font, foregroundStyle, lineLimit, monospacedDigit, padding, widgetURL } from '@expo/ui/swift-ui/modifiers';
import { createLiveActivity, type LiveActivityEnvironment } from 'expo-widgets';
import type { LiveActivityContent } from '../session/liveActivity';

/** What the layout draws: the session's content plus its phase's symbol and colour. */
export type TaskActivitySymbol = NonNullable<ComponentProps<typeof Image>['systemName']>;
export type TaskActivityProps = LiveActivityContent & { symbol: TaskActivitySymbol; tint: string };

/**
 * The tasks' Live Activity. The `'widget'` function is compiled to a string
 * and runs in the widget extension: it reads only its props and environment
 * and the SwiftUI components, no app code or closures. The URL a tap opens
 * follows the task shown on the Lock Screen and in the expanded island; the
 * compact island opens the one the activity started with.
 */
const TaskActivity = (props: TaskActivityProps, environment: LiveActivityEnvironment) => {
  'widget';
  const stale = environment.isStale === true;
  const tint = stale ? '#9e9e9e' : props.tint;
  const status = stale ? props.paused : props.status;
  const active = props.running + props.waiting;
  return {
    banner: (
      <HStack spacing={12} modifiers={[padding({ all: 14 }), widgetURL(props.url)]}>
        <Image systemName={props.symbol} color={tint} size={28} />
        <VStack alignment="leading" spacing={2}>
          <Text modifiers={[font({ weight: 'semibold', size: 15 }), lineLimit(1)]}>{props.title}</Text>
          <Text modifiers={[font({ size: 13 }), foregroundStyle(tint), lineLimit(1)]}>{status}</Text>
          {props.detail ? <Text modifiers={[font({ size: 12 }), foregroundStyle({ type: 'hierarchical', style: 'secondary' }), lineLimit(1)]}>{props.detail}</Text> : null}
        </VStack>
        <Spacer />
        {/* Stale counts are no longer true, and the paused line needs the room. */}
        {stale ? null : <Text modifiers={[font({ size: 12 }), foregroundStyle({ type: 'hierarchical', style: 'secondary' }), lineLimit(2)]}>{props.counts}</Text>}
      </HStack>
    ),
    compactLeading: <Image systemName={props.symbol} color={tint} />,
    compactTrailing: active > 0
      ? <Text modifiers={[font({ weight: 'semibold', size: 14 }), monospacedDigit(), foregroundStyle(tint)]}>{String(active)}</Text>
      : <Text modifiers={[font({ size: 13 }), foregroundStyle(tint)]}>{props.status}</Text>,
    minimal: <Image systemName={props.symbol} color={tint} />,
    expandedLeading: (
      <HStack spacing={6} modifiers={[padding({ leading: 4 })]}>
        <Image systemName={props.symbol} color={tint} />
        <Text modifiers={[font({ weight: 'semibold', size: 14 }), foregroundStyle(tint), lineLimit(1)]}>{status}</Text>
      </HStack>
    ),
    expandedTrailing: stale ? null : <Text modifiers={[font({ size: 13 }), foregroundStyle({ type: 'hierarchical', style: 'secondary' }), monospacedDigit(), lineLimit(1), padding({ trailing: 4 })]}>{props.counts}</Text>,
    expandedBottom: (
      <VStack alignment="leading" spacing={2} modifiers={[padding({ horizontal: 4, bottom: 4 }), widgetURL(props.url)]}>
        <Text modifiers={[font({ weight: 'semibold', size: 16 }), lineLimit(1)]}>{props.title}</Text>
        {props.detail ? <Text modifiers={[font({ size: 13 }), foregroundStyle({ type: 'hierarchical', style: 'secondary' }), lineLimit(1)]}>{props.detail}</Text> : null}
      </VStack>
    ),
  };
};

export default createLiveActivity<TaskActivityProps>('TaskActivity', TaskActivity);
