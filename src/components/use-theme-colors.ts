import { useCSSVariable } from 'uniwind';

/** Semantic colours of global.css's theme (`--color-<name>`). */
export type ThemeColor =
  | 'background'
  | 'foreground'
  | 'card'
  | 'card-foreground'
  | 'primary'
  | 'primary-foreground'
  | 'secondary'
  | 'secondary-foreground'
  | 'muted'
  | 'muted-foreground'
  | 'accent'
  | 'accent-foreground'
  | 'accent-50'
  | 'accent-100'
  | 'accent-200'
  | 'accent-300'
  | 'accent-400'
  | 'accent-500'
  | 'accent-600'
  | 'accent-700'
  | 'border'
  | 'input'
  | 'ring'
  | 'destructive'
  | 'success'
  | 'warning'
  | 'background-full'
  | 'background-primary-default'
  | 'background-secondary-default'
  | 'background-tertiary-default'
  | 'text-primary'
  | 'text-secondary'
  | 'text-tertiary'
  | 'text-accent'
  | 'text-error-primary'
  | 'foreground-icon-primary'
  | 'foreground-icon-secondary'
  | 'border-button-default'
  | 'separator-border'
  | 'effort-none'
  | 'effort-minimal'
  | 'effort-low'
  | 'effort-medium'
  | 'effort-high'
  | 'effort-xhigh';

export function useThemeColors(names: readonly ThemeColor[]): string[] {
  const values = useCSSVariable(names.map((name) => `--color-${name}`));
  return values.map((value) => (typeof value === 'string' ? value : 'transparent'));
}
