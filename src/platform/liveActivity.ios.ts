import { requireOptionalNativeModule } from 'expo';
import type { LiveActivity, LiveActivityDismissalPolicy, LiveActivityFactory } from 'expo-widgets';
import type { LiveActivityContent, LiveActivityPhase, LiveActivityPresenter } from '../session/liveActivity';
import type { TaskActivityProps, TaskActivitySymbol } from './live-activity-layout.ios';

/** The island is always dark: these are `global.css`'s dark `primary`, `warning`, `success` and `destructive`. */
const PHASE_STYLE: Record<LiveActivityPhase, { symbol: TaskActivitySymbol; tint: string }> = {
  running: { symbol: 'play.circle.fill', tint: '#0285f7' },
  waiting: { symbol: 'hand.raised.fill', tint: '#fbbf24' },
  done: { symbol: 'checkmark.circle.fill', tint: '#34d399' },
  failed: { symbol: 'xmark.octagon.fill', tint: '#f87171' },
};

// A development build made before expo-widgets was added has no native module.
const available = requireOptionalNativeModule('ExpoWidgets') != null;

let factory: LiveActivityFactory<TaskActivityProps> | null = null;
let current: LiveActivity<TaskActivityProps> | null = null;

function taskActivity(): LiveActivityFactory<TaskActivityProps> {
  if (!factory) {
    // Loaded on first use, never in a build without the native module:
    // expo-widgets requires it as soon as it is imported.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const layout: { default: LiveActivityFactory<TaskActivityProps> } = require('./live-activity-layout.ios');
    factory = layout.default;
  }
  return factory;
}

const propsOf = (content: LiveActivityContent): TaskActivityProps => ({ ...content, ...PHASE_STYLE[content.phase] });

/**
 * The tasks' Live Activity through expo-widgets (ActivityKit). Starting can
 * throw when the user turned Live Activities off for TodeX or the system's
 * limit is reached; the session reports it and tries again on the next change.
 */
export const liveActivityPresenter: LiveActivityPresenter = {
  supported: () => available,
  async show(content, staleAt) {
    const props = propsOf(content);
    const stale = staleAt === undefined ? undefined : new Date(staleAt);
    if (current) {
      await current.update(props, stale);
      return;
    }
    current = taskActivity().start(props, content.url, stale);
  },
  async end(content, dismissAt) {
    if (!available) return;
    const instances = current ? [current] : taskActivity().getInstances();
    current = null;
    const props = content ? propsOf(content) : undefined;
    const policy: LiveActivityDismissalPolicy = dismissAt === undefined ? 'immediate' : { after: new Date(dismissAt) };
    await Promise.all(instances.map((instance) => instance.end(policy, props, new Date())));
  },
};
