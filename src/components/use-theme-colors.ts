import { useCSSVariable } from 'uniwind';

/** Semantic colours of global.css's theme (`--color-<name>`). */
export type ThemeColor =
  | 'background' | 'surface' | 'foreground' | 'muted' | 'border' | 'border-strong'
  | 'primary' | 'on-primary' | 'destructive' | 'success' | 'warning';

/**
 * The theme's current colours for props that take a colour value instead of
 * a class (SVG fills, native headers, the terminal page); they follow light
 * and dark like `className` does.
 */
export function useThemeColors(names: readonly ThemeColor[]): string[] {
  const values = useCSSVariable(names.map((name) => `--color-${name}`));
  return values.map((value) => (typeof value === 'string' ? value : 'transparent'));
}
