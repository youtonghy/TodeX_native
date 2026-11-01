import { useCSSVariable } from 'uniwind';

/** Semantic colours of global.css's theme (`--color-<name>`). */
export type ThemeColor =
  | 'background' | 'foreground' | 'card' | 'card-foreground' | 'primary' | 'primary-foreground'
  | 'secondary' | 'secondary-foreground' | 'muted' | 'muted-foreground' | 'accent' | 'accent-foreground'
  | 'border' | 'input' | 'ring' | 'destructive' | 'success' | 'warning';

/**
 * The theme's current colours for props that take a colour value instead of
 * a class (SVG fills, native headers, the terminal page); they follow light
 * and dark like `className` does.
 */
export function useThemeColors(names: readonly ThemeColor[]): string[] {
  const values = useCSSVariable(names.map((name) => `--color-${name}`));
  return values.map((value) => (typeof value === 'string' ? value : 'transparent'));
}
