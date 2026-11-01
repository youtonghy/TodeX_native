import type { ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useCSSVariable } from 'uniwind';

/**
 * A circular progress mark (0–1) over the theme's muted colour, with an
 * optional label in the middle (what HeroUI Pro's ProgressCircle drew).
 */
export function ProgressRing({ value, size = 20, strokeWidth = 2.5, tone = 'primary', accessibilityLabel, children }: {
  value: number;
  size?: number;
  strokeWidth?: number;
  tone?: 'primary' | 'warning';
  accessibilityLabel?: string;
  children?: ReactNode;
}) {
  const [track, fill] = useCSSVariable(['--color-muted', tone === 'warning' ? '--color-warning' : '--color-primary']);
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const progress = Math.min(1, Math.max(0, value));
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
      style={{ width: size, height: size }}
      className="items-center justify-center"
    >
      <Svg width={size} height={size} style={{ position: 'absolute' }}>
        <Circle cx={size / 2} cy={size / 2} r={radius} stroke={String(track ?? 'transparent')} strokeWidth={strokeWidth} fill="none" />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={String(fill ?? 'transparent')}
          strokeWidth={strokeWidth}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={circumference * (1 - progress)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      {children}
    </View>
  );
}
