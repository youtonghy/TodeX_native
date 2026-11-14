import { cx } from '../../../utils/cx';

export type CardSize = 'default' | 'sm' | 'md' | 'lg';
export type CardVariant = 'elevated' | 'outline' | 'ghost' | 'filled';

const SIZE_CLASS: Record<CardSize, string> = {
  sm: 'p-3 gap-3',
  default: 'p-4 gap-6',
  md: 'p-4 gap-4',
  lg: 'p-5 gap-6',
};

const VARIANT_CLASS: Record<CardVariant, string> = {
  elevated: 'bg-background-primary-default border border-separator-border shadow-card',
  outline: 'bg-background-primary-default border border-separator-border',
  ghost: 'bg-transparent border-0',
  filled: 'bg-background-secondary-default border border-transparent',
};

export function cardStyle({
  size = 'default',
  variant = 'elevated',
  class: className,
}: {
  size?: CardSize;
  variant?: CardVariant;
  class?: string;
} = {}): string {
  return cx('flex-col rounded-xl', VARIANT_CLASS[variant], SIZE_CLASS[size], className);
}
