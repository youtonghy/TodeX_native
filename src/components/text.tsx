import type { ComponentProps, Ref } from 'react';
import { Text as NativeText, View, type ViewProps } from 'react-native';

// Text in beUI's type scale: the system font, `text-foreground`, weights through
// font-medium / font-semibold / font-bold. Class strings stay literal so Uniwind
// finds them.

const TEXT_SIZES = {
  '2xs': 'text-[10px]',
  xs: 'text-xs',
  sm: 'text-sm',
  md: 'text-base',
  lg: 'text-lg',
  xl: 'text-xl',
  '2xl': 'text-2xl',
  '3xl': 'text-3xl',
} as const;

export type TextSize = keyof typeof TEXT_SIZES;

export type TextProps = ComponentProps<typeof NativeText> & {
  /** Defaults to `md`. */
  size?: TextSize;
  bold?: boolean;
  ref?: Ref<NativeText>;
};

/** Body text; `className` adds colour (`text-muted`), weight and layout. */
export function Text({ size = 'md', bold = false, className, ...props }: TextProps) {
  return (
    <NativeText
      maxFontSizeMultiplier={2}
      {...props}
      className={`text-foreground ${TEXT_SIZES[size]} ${bold ? 'font-bold' : ''} ${className ?? ''}`}
    />
  );
}

const HEADING_SIZES = {
  xs: 'text-sm',
  sm: 'text-base',
  md: 'text-lg',
  lg: 'text-xl',
  xl: 'text-2xl',
  '2xl': 'text-3xl',
} as const;

export type HeadingProps = ComponentProps<typeof NativeText> & {
  /** Defaults to `lg`. */
  size?: keyof typeof HEADING_SIZES;
  ref?: Ref<NativeText>;
};

/** A title, read as a heading. */
export function Heading({ size = 'lg', className, ...props }: HeadingProps) {
  return (
    <NativeText
      role="heading"
      accessibilityRole="header"
      maxFontSizeMultiplier={2}
      {...props}
      className={`font-semibold tracking-tight text-foreground ${HEADING_SIZES[size]} ${className ?? ''}`}
    />
  );
}

/** A hairline between rows or sections. */
export function Divider({ orientation = 'horizontal', className, ...props }: ViewProps & { orientation?: 'horizontal' | 'vertical' }) {
  return (
    <View
      {...props}
      aria-orientation={orientation}
      className={`bg-border ${orientation === 'vertical' ? 'h-full w-px' : 'h-px'} ${className ?? ''}`}
    />
  );
}
