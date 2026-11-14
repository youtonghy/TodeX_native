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
  accent: 'text-badge-new-text',
  success: 'text-status-lime-text',
  warning: 'text-status-yellow-text',
  danger: 'text-status-rose-text',
};

/** A compact BoardUI status or count chip. */
export function Tag({ tone = 'default', children, className }: { tone?: TagTone; children: ReactNode; className?: string }) {
  return (
    <Chip tone={TONE_MAP[tone]} className={cx('rounded-md px-2 py-0.5', className)}>
      <Text maxFontSizeMultiplier={2} numberOfLines={1} className={cx('text-caption-1-medium', TEXT_COLOR[tone])}>
        {children}
      </Text>
    </Chip>
  );
}
