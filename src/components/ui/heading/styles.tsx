import { Platform } from 'react-native';
import { cx } from '../../../utils/cx';

export type HeadingSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '3xl' | '4xl' | '5xl';

const HEADING_SIZE_CLASS: Record<HeadingSize, string> = {
  xs: 'text-body-semibold',
  sm: 'text-headline-semibold',
  md: 'text-title-3-semibold',
  lg: 'text-title-2-semibold',
  xl: 'text-title-1-semibold',
  '2xl': 'text-display-4-semibold',
  '3xl': 'text-display-3-semibold',
  '4xl': 'text-display-2-semibold',
  '5xl': 'text-display-1-semibold',
};

const BASE_WEB =
  Platform.OS === 'web'
    ? 'my-0 bg-transparent border-0 text-start whitespace-pre-wrap'
    : '';

export type HeadingStyleOptions = {
  size?: HeadingSize;
  isTruncated?: boolean;
  bold?: boolean;
  underline?: boolean;
  strikeThrough?: boolean;
  sub?: boolean;
  italic?: boolean;
  highlight?: boolean;
  class?: string;
};

export function headingStyle({
  size = 'lg',
  isTruncated,
  bold,
  underline,
  strikeThrough,
  sub,
  italic,
  highlight,
  class: className,
}: HeadingStyleOptions = {}): string {
  return cx(
    'font-semibold my-0 text-text-primary',
    BASE_WEB,
    HEADING_SIZE_CLASS[size],
    isTruncated && 'web:truncate',
    bold && 'font-bold',
    underline && 'underline',
    strikeThrough && 'line-through',
    sub && 'text-caption-1-semibold',
    italic && 'italic',
    highlight && 'bg-yellow-500',
    className
  );
}
