import { extendTailwindMerge, type ClassNameValue } from 'tailwind-merge';

const TYPOGRAPHY_TOKENS = [
  '2xs',
  'large-title',
  'large-title-regular',
  'large-title-medium',
  'large-title-semibold',
  'large-title-bold',
  'display-1',
  'display-1-regular',
  'display-1-medium',
  'display-1-semibold',
  'display-1-bold',
  'display-2',
  'display-2-regular',
  'display-2-medium',
  'display-2-semibold',
  'display-2-bold',
  'display-3',
  'display-3-regular',
  'display-3-medium',
  'display-3-semibold',
  'display-3-bold',
  'display-4',
  'display-4-regular',
  'display-4-medium',
  'display-4-semibold',
  'display-4-bold',
  'title-1',
  'title-1-regular',
  'title-1-medium',
  'title-1-semibold',
  'title-1-bold',
  'title-2',
  'title-2-regular',
  'title-2-medium',
  'title-2-semibold',
  'title-2-bold',
  'title-3',
  'title-3-regular',
  'title-3-medium',
  'title-3-semibold',
  'title-3-bold',
  'headline',
  'headline-regular',
  'headline-medium',
  'headline-semibold',
  'headline-bold',
  'body',
  'body-regular',
  'body-medium',
  'body-semibold',
  'body-bold',
  'body-2',
  'body-2-regular',
  'body-2-medium',
  'body-2-semibold',
  'body-2-bold',
  'caption-1',
  'caption-1-regular',
  'caption-1-medium',
  'caption-1-semibold',
  'caption-1-bold',
  'caption-2',
  'caption-2-regular',
  'caption-2-medium',
  'caption-2-semibold',
  'caption-2-bold',
] as const;

const RADIUS_TOKENS = ['2lg', '2-5xl', 'notification-card'] as const;
const SHADOW_TOKENS = ['card', 'dropdown'] as const;

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [...TYPOGRAPHY_TOKENS],
      radius: [...RADIUS_TOKENS],
      shadow: [...SHADOW_TOKENS],
    },
  },
});

/** Merges class names while resolving conflicting Tailwind / BoardUI utilities. */
export function cx(...inputs: ClassNameValue[]): string {
  return twMerge(...inputs);
}

/** Identity helper marking structured class maps for static tooling/sorting. */
export function sortCx<T extends Record<string, unknown>>(classes: T): T {
  return classes;
}
