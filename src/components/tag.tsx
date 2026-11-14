import type { ReactNode } from 'react';
import { cx } from '../utils/cx';
import { Chip, type ChipTone } from './ui/badge';
import { Text } from './ui/text';

export type TagTone = 'default' | 'accent' | 'success' | 'warning' | 'danger';

const TONE_MAP: Record<TagTone, ChipTone> = {
  default: 'neutral',
  accent: 'accent',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
};

const TEXT_COLOR: Record<TagTone, string> = {
  default: 'text-text-secondary',
  accent: 'text-text-accent',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-destructive',
};

const SURFACE_COLOR: Record<TagTone, string> = {
  default: 'bg-background-tertiary-default',
  accent: 'bg-accent-500/15',
  success: 'bg-success/15',
  warning: 'bg-warning/15',
  danger: 'bg-destructive/15',
};

/** A compact BoardUI status or count chip. */
export function Tag({ tone = 'default', children, className }: { tone?: TagTone; children: ReactNode; className?: string }) {
  return (
    <Chip tone={TONE_MAP[tone]} className={cx('rounded-md px-1.5 py-0.5', SURFACE_COLOR[tone], className)}>
      <Text maxFontSizeMultiplier={2} numberOfLines={1} className={cx('text-caption-1-medium', TEXT_COLOR[tone])}>
        {children}
      </Text>
    </Chip>
  );
}
