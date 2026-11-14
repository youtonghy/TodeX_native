import { Platform } from 'react-native';
import { cx } from '../../../utils/cx';

export type TextScale =
  | 'large-title'
  | 'display-1'
  | 'display-2'
  | 'display-3'
  | 'display-4'
  | 'title-1'
  | 'title-2'
  | 'title-3'
  | 'headline'
  | 'body'
  | 'body-2'
  | 'caption-1'
  | 'caption-2';

export type TextWeight = 'regular' | 'medium' | 'semibold' | 'bold';
export type TextTone = 'primary' | 'secondary' | 'tertiary' | 'disabled' | 'accent' | 'danger' | 'white';

export type LegacyTextSize =
  | '2xs'
  | 'xs'
  | 'sm'
  | 'md'
  | 'lg'
  | 'xl'
  | '2xl'
  | '3xl'
  | '4xl'
  | '5xl'
  | '6xl';

const SCALE_SIZE_CLASS: Record<TextScale, Record<TextWeight, string>> = {
  'large-title': {
    regular: 'text-large-title-regular',
    medium: 'text-large-title-medium',
    semibold: 'text-large-title-semibold',
    bold: 'text-large-title-bold',
  },
  'display-1': {
    regular: 'text-display-1-regular',
    medium: 'text-display-1-medium',
    semibold: 'text-display-1-semibold',
    bold: 'text-display-1-bold',
  },
  'display-2': {
    regular: 'text-display-2-regular',
    medium: 'text-display-2-medium',
    semibold: 'text-display-2-semibold',
    bold: 'text-display-2-bold',
  },
  'display-3': {
    regular: 'text-display-3-regular',
    medium: 'text-display-3-medium',
    semibold: 'text-display-3-semibold',
    bold: 'text-display-3-bold',
  },
  'display-4': {
    regular: 'text-display-4-regular',
    medium: 'text-display-4-medium',
    semibold: 'text-display-4-semibold',
    bold: 'text-display-4-bold',
  },
  'title-1': {
    regular: 'text-title-1-regular',
    medium: 'text-title-1-medium',
    semibold: 'text-title-1-semibold',
    bold: 'text-title-1-bold',
  },
  'title-2': {
    regular: 'text-title-2-regular',
    medium: 'text-title-2-medium',
    semibold: 'text-title-2-semibold',
    bold: 'text-title-2-bold',
  },
  'title-3': {
    regular: 'text-title-3-regular',
    medium: 'text-title-3-medium',
    semibold: 'text-title-3-semibold',
    bold: 'text-title-3-bold',
  },
  headline: {
    regular: 'text-headline-regular',
    medium: 'text-headline-medium',
    semibold: 'text-headline-semibold',
    bold: 'text-headline-bold',
  },
  body: {
    regular: 'text-body-regular',
    medium: 'text-body-medium',
    semibold: 'text-body-semibold',
    bold: 'text-body-bold',
  },
  'body-2': {
    regular: 'text-body-2-regular',
    medium: 'text-body-2-medium',
    semibold: 'text-body-2-semibold',
    bold: 'text-body-2-bold',
  },
  'caption-1': {
    regular: 'text-caption-1-regular',
    medium: 'text-caption-1-medium',
    semibold: 'text-caption-1-semibold',
    bold: 'text-caption-1-bold',
  },
  'caption-2': {
    regular: 'text-caption-2-regular',
    medium: 'text-caption-2-medium',
    semibold: 'text-caption-2-semibold',
    bold: 'text-caption-2-bold',
  },
};

const LEGACY_SIZE_TO_CLASS: Record<LegacyTextSize, string> = {
  '2xs': 'text-2xs',
  xs: 'text-caption-1-regular',
  sm: 'text-body-2-regular',
  md: 'text-body-regular',
  lg: 'text-headline-regular',
  xl: 'text-title-3-regular',
  '2xl': 'text-title-2-regular',
  '3xl': 'text-title-1-regular',
  '4xl': 'text-display-4-regular',
  '5xl': 'text-display-3-regular',
  '6xl': 'text-display-2-regular',
};

const TONE_CLASS: Record<TextTone, string> = {
  primary: 'text-text-primary',
  secondary: 'text-text-secondary',
  tertiary: 'text-text-tertiary',
  disabled: 'text-text-disabled',
  accent: 'text-text-accent',
  danger: 'text-text-error-primary',
  white: 'text-white',
};

const BASE_WEB =
  Platform.OS === 'web'
    ? 'my-0 bg-transparent border-0 text-start whitespace-pre-wrap'
    : '';

export type TextStyleOptions = {
  variant?: TextScale;
  weight?: TextWeight;
  tone?: TextTone;
  size?: LegacyTextSize;
  isTruncated?: boolean;
  bold?: boolean;
  underline?: boolean;
  strikeThrough?: boolean;
  sub?: boolean;
  italic?: boolean;
  highlight?: boolean;
  class?: string;
};

export function textStyle({
  variant,
  weight,
  tone = 'primary',
  size = 'md',
  isTruncated,
  bold,
  underline,
  strikeThrough,
  sub,
  italic,
  highlight,
  class: className,
}: TextStyleOptions = {}): string {
  const resolvedWeight: TextWeight = weight ?? (bold ? 'bold' : 'regular');
  const typeClass = variant
    ? SCALE_SIZE_CLASS[variant][resolvedWeight]
    : LEGACY_SIZE_TO_CLASS[size];

  return cx(
    'font-normal',
    BASE_WEB,
    typeClass,
    TONE_CLASS[tone],
    isTruncated && 'web:truncate',
    bold && 'font-bold',
    underline && 'underline',
    strikeThrough && 'line-through',
    sub && 'text-caption-1-regular',
    italic && 'italic',
    highlight && 'bg-yellow-500',
    className
  );
}
