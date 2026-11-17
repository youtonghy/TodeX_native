import { createContext, useContext, useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle, Path, SvgXml } from 'react-native-svg';
import { PROVIDER_ICONS, type ProviderIconKey } from '../../platform/provider-icons';
import type { WorkspaceStatus } from '../../session/sidebarTree';
import { Icon, type IconName } from '../icon';
import { useThemeColors } from '../use-theme-colors';

/** The desktop ProviderIcon's brand match. */
function brandOf(provider: string): ProviderIconKey | null {
  const id = provider.trim().toLowerCase();
  if (id === 'claude-code' || id.includes('claude')) return 'claudeCode';
  if (id === 'codex' || id.includes('codex')) return 'codex';
  if (id === 'pi') return 'pi';
  if (id === 'grok-build' || id === 'grok') return 'grok';
  if (id === 'devin' || id === 'devin-cli' || id === 'devin_cli') return 'devin';
  if (id === 'opencode' || id === 'open-code' || id === 'open_code') return 'opencode';
  if (id === 'antigravity' || id === 'agy' || id === 'antigravity-cli') return 'antigravity';
  if (id === 'deepseek-harness' || id === 'deepseek_harness' || id === 'dsh') return 'deepseek';
  if (id === 'omp' || id === 'oh-my-pi' || id === 'oh_my_pi') return 'omp';
  return null;
}

/** The agent's brand mark, or a generic one for an agent without a mark. */
export function ProviderIcon({ provider, color, size = 16 }: { provider: string; color: string; size?: number }) {
  const brand = brandOf(provider);
  if (!brand) return <Icon name="hardware-chip-outline" size={size} color={color} />;
  return <SvgXml xml={PROVIDER_ICONS[brand]} width={size} height={size} color={color} />;
}

/** The desktop's workspace icon keys (`WorkspaceRecord.icon`) as line icons; unknown keys get the folder. */
const WORKSPACE_ICONS: Record<string, IconName> = {
  folder: 'folder-outline',
  'folder-open': 'folder-open-outline',
  code: 'code-slash-outline',
  braces: 'code-working-outline',
  terminal: 'terminal-outline',
  git: 'git-branch-outline',
  apps: 'apps-outline',
  briefcase: 'briefcase-outline',
  rocket: 'rocket-outline',
  star: 'star-outline',
  flask: 'flask-outline',
  bug: 'bug-outline',
  book: 'book-outline',
  cloud: 'cloud-outline',
  database: 'server-outline',
  globe: 'globe-outline',
  tools: 'construct-outline',
  gamepad: 'game-controller-outline',
  robot: 'hardware-chip-outline',
  palette: 'color-palette-outline',
};

export function WorkspaceGlyph({ icon, color, size = 16 }: { icon?: string; color: string; size?: number }) {
  return <Icon name={(icon && WORKSPACE_ICONS[icon]) || 'folder-outline'} size={size} color={color} />;
}

/** Status colours: running (success), needs attention (warning), unread (primary), as the desktop's emerald, yellow and accent. */
export function useStatusColors(): Record<WorkspaceStatus, string> {
  const [success, warning, primary] = useThemeColors(['success', 'warning', 'primary']);
  return { working: success, issue: warning, unread: primary };
}

export const STATUS_DOT_CLASS: Record<WorkspaceStatus, string> = { working: 'bg-success', issue: 'bg-warning', unread: 'bg-primary' };

/**
 * Whether the list holding these icons is on screen. The phone's list screen
 * stays mounted under a pushed conversation; its rings stop there instead of
 * animating unseen (the wide layout's sidebar is always shown).
 */
export const ListOnScreen = createContext(true);

/** 0→1 progress repeating while `active` and on screen, still under Reduce Motion. */
function useLoop(active: boolean, start: (value: SharedValue<number>) => void) {
  const reduce = useReducedMotion();
  const shown = useContext(ListOnScreen);
  const progress = useSharedValue(0);
  useEffect(() => {
    if (!active || reduce || !shown) {
      cancelAnimation(progress);
      progress.value = 0;
      return undefined;
    }
    start(progress);
    return () => cancelAnimation(progress);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start is fixed per ring; the loop restarts only when it starts or stops running
  }, [active, reduce, shown, progress]);
  return { progress, still: !active || reduce };
}

function useSpin(active: boolean, duration: number) {
  const { progress } = useLoop(active, (value) => {
    value.value = 0;
    value.value = withRepeat(withTiming(1, { duration, easing: Easing.linear }), -1);
  });
  return useAnimatedStyle(() => ({ transform: [{ rotate: `${progress.value * 360}deg` }] }));
}

function arcPath(radius: number, startDeg: number, endDeg: number) {
  const point = (deg: number) => {
    const rad = ((deg - 90) * Math.PI) / 180;
    return [12 + radius * Math.cos(rad), 12 + radius * Math.sin(rad)] as const;
  };
  const [x1, y1] = point(startDeg);
  const [x2, y2] = point(endDeg);
  const large = ((endDeg - startDeg) % 360) > 180 ? 1 : 0;
  return `M ${x1.toFixed(3)} ${y1.toFixed(3)} A ${radius} ${radius} 0 ${large} 1 ${x2.toFixed(3)} ${y2.toFixed(3)}`;
}

const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

function Orbit({ color, working }: { color: string; working: boolean }) {
  const spin = useSpin(working, 900);
  return (
    <>
      <Svg viewBox="0 0 24 24" style={FILL} fill="none">
        <Circle cx="12" cy="12" r="10.4" stroke={color} strokeOpacity={working ? 0.22 : 0.55} strokeWidth="1.9" />
      </Svg>
      {working ? (
        <Animated.View style={[FILL, spin]}>
          <Svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
            <Path d={arcPath(10.4, 0, 95)} stroke={color} strokeWidth="1.9" strokeLinecap="round" />
          </Svg>
        </Animated.View>
      ) : null}
    </>
  );
}

function Pulse({ color, working }: { color: string; working: boolean }) {
  const { progress, still } = useLoop(working, (value) => {
    value.value = 0;
    value.value = withRepeat(withTiming(1, { duration: 1000, easing: Easing.inOut(Easing.ease) }), -1, true);
  });
  const breathe = useAnimatedStyle(() => (still
    ? { opacity: working ? 1 : 0.8, transform: [{ scale: 1 }] }
    : { opacity: 0.35 + 0.65 * progress.value, transform: [{ scale: 0.92 + 0.08 * progress.value }] }));
  return <Animated.View style={[FILL, { borderRadius: 999, borderWidth: 1.5, borderColor: color }, breathe]} />;
}

function WaveDot({ color, working, delay }: { color: string; working: boolean; delay: number }) {
  const { progress, still } = useLoop(working, (value) => {
    value.value = 0;
    value.value = withDelay(delay, withRepeat(withSequence(
      withTiming(1, { duration: 360, easing: Easing.inOut(Easing.ease) }),
      withTiming(0, { duration: 360, easing: Easing.inOut(Easing.ease) }),
      withTiming(0, { duration: 480 }),
    ), -1));
  });
  const wave = useAnimatedStyle(() => (still
    ? { opacity: 0.8, transform: [{ translateY: 0 }] }
    : { opacity: 0.55 + 0.45 * progress.value, transform: [{ translateY: -2.5 * progress.value }] }));
  return <Animated.View style={[{ width: 3.5, height: 3.5, borderRadius: 2, backgroundColor: color }, wave]} />;
}

function Ellipsis({ color, working }: { color: string; working: boolean }) {
  return (
    <View style={{ position: 'absolute', left: 0, right: 0, bottom: -1, flexDirection: 'row', justifyContent: 'center', gap: 3 }}>
      {[0, 150, 300].map((delay) => <WaveDot key={delay} color={color} working={working} delay={delay} />)}
    </View>
  );
}

function Beads({ color, working }: { color: string; working: boolean }) {
  const spin = useSpin(working, 1600);
  const dots = Array.from({ length: 8 }, (_, index) => {
    const rad = ((index * 45 - 90) * Math.PI) / 180;
    return { x: 12 + 10.4 * Math.cos(rad), y: 12 + 10.4 * Math.sin(rad), head: index === 0 };
  });
  return (
    <>
      <Svg viewBox="0 0 24 24" style={FILL} fill="none">
        {dots.map((dot, index) => (working && dot.head ? null : (
          <Circle key={index} cx={dot.x.toFixed(3)} cy={dot.y.toFixed(3)} r="1.35" fill={color} fillOpacity={working ? 0.28 : 0.5} />
        )))}
      </Svg>
      {working ? (
        <Animated.View style={[FILL, spin]}>
          <Svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
            <Circle cx="12" cy="1.6" r="1.35" fill={color} />
          </Svg>
        </Animated.View>
      ) : null}
    </>
  );
}

function Arc({ color, working }: { color: string; working: boolean }) {
  const spin = useSpin(working, 1400);
  return (
    <Animated.View style={[FILL, spin]}>
      <Svg viewBox="0 0 24 24" width="100%" height="100%" fill="none">
        <Path d={arcPath(10.6, 140, 400)} stroke={color} strokeWidth="1.9" strokeLinecap="round" />
      </Svg>
    </Animated.View>
  );
}

const RINGS = { orbit: Orbit, pulse: Pulse, ellipsis: Ellipsis, beads: Beads, arc: Arc } as const;

const isRingStyle = (style: string | undefined): style is keyof typeof RINGS => Boolean(style && style in RINGS);

/**
 * The desktop's workspace status ring around the workspace icon, in the
 * workspace's `ringStyle` ('orbit' when unset or unknown); it moves while a
 * conversation runs, unless Reduce Motion is on.
 */
export function WorkspaceStatusRing({ status, ringStyle }: { status: WorkspaceStatus; ringStyle?: string }) {
  const colors = useStatusColors();
  const Ring = RINGS[isRingStyle(ringStyle) ? ringStyle : 'orbit'];
  return (
    <View pointerEvents="none" style={FILL}>
      <Ring color={colors[status]} working={status === 'working'} />
    </View>
  );
}
