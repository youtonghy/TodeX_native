import type { ReactNode } from 'react';
import { Badge, BadgeText } from './ui/badge';

export type TagTone = 'default' | 'accent' | 'success' | 'warning' | 'danger';

const TONES: Record<TagTone, { variant: 'default' | 'secondary' | 'destructive' | 'outline'; frame?: string; text?: string }> = {
  default: { variant: 'secondary' },
  accent: { variant: 'default' },
  success: { variant: 'outline', frame: 'border-success/50', text: 'text-success' },
  warning: { variant: 'outline', frame: 'border-warning/50', text: 'text-warning' },
  danger: { variant: 'destructive' },
};

/** A small status or count label on gluestack's Badge. */
export function Tag({ tone = 'default', children, className }: { tone?: TagTone; children: ReactNode; className?: string }) {
  const { variant, frame, text } = TONES[tone];
  return (
    <Badge variant={variant} className={`self-center ${frame ?? ''} ${className ?? ''}`}>
      <BadgeText className={`normal-case ${text ?? ''}`} numberOfLines={1}>{children}</BadgeText>
    </Badge>
  );
}
