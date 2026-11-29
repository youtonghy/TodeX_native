import type { ReactNode } from 'react';
import { AnimatedBadge, type AnimatedBadgeStatus } from '@todex/beui/beui/components/animated-badge';

export type TagTone = 'default' | 'accent' | 'success' | 'warning' | 'danger';

const STATUS: Record<TagTone, AnimatedBadgeStatus> = {
  default: 'neutral',
  accent: 'info',
  success: 'success',
  warning: 'warning',
  danger: 'danger',
};

/** A small status or count label on beUI's AnimatedBadge; a changing count rolls. */
export function Tag({ tone = 'default', children, className }: { tone?: TagTone; children: ReactNode; className?: string }) {
  return (
    <AnimatedBadge status={STATUS[tone]} size="sm" showIcon={false} className={`self-center ${className ?? ''}`}>
      {children}
    </AnimatedBadge>
  );
}
