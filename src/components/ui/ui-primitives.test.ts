import { cardStyle } from './card/styles';
import { headingStyle } from './heading/styles';
import { textStyle } from './text/styles';

describe('BoardUI primitive style builders', () => {
  describe('textStyle', () => {
    test('builds BoardUI typography, weight, and tone classes', () => {
      const classes = textStyle({ variant: 'body-2', weight: 'medium', tone: 'secondary' }).split(' ');
      expect(classes).toContain('text-body-2-medium');
      expect(classes).toContain('text-text-secondary');
      expect(classes).toContain('font-normal');
    });

    test('uses bold weight for variant when bold is set without explicit weight', () => {
      const classes = textStyle({ variant: 'title-2', bold: true }).split(' ');
      expect(classes).toContain('text-title-2-bold');
      expect(classes).toContain('font-bold');
      expect(classes).toContain('text-text-primary');
    });

    test('maps legacy size props to BoardUI composite typography classes', () => {
      expect(textStyle({ size: 'xs' })).toContain('text-caption-1-regular');
      expect(textStyle({ size: 'sm' })).toContain('text-body-2-regular');
      expect(textStyle({ size: 'md' })).toContain('text-body-regular');
      expect(textStyle({ size: 'lg' })).toContain('text-headline-regular');
      expect(textStyle({ size: 'xl' })).toContain('text-title-3-regular');
    });

    test('preserves typography class when overriding color and overrides typography when replaced', () => {
      const colorOverride = textStyle({ variant: 'body-2', weight: 'medium', class: 'text-text-accent' }).split(' ');
      expect(colorOverride).toContain('text-body-2-medium');
      expect(colorOverride).toContain('text-text-accent');
      expect(colorOverride).not.toContain('text-text-primary');

      const sizeOverride = textStyle({ variant: 'body', class: 'text-title-1-bold' }).split(' ');
      expect(sizeOverride).toContain('text-title-1-bold');
      expect(sizeOverride).not.toContain('text-body-regular');
    });
  });

  describe('headingStyle', () => {
    test('maps Heading sizes to BoardUI semibold title classes', () => {
      expect(headingStyle({ size: 'xs' })).toContain('text-body-semibold');
      expect(headingStyle({ size: 'sm' })).toContain('text-headline-semibold');
      expect(headingStyle({ size: 'md' })).toContain('text-title-3-semibold');
      expect(headingStyle()).toContain('text-title-2-semibold');
      expect(headingStyle()).toContain('text-text-primary');
    });

    test('lets caller override heading text color cleanly', () => {
      const classes = headingStyle({ size: 'md', class: 'text-text-accent' }).split(' ');
      expect(classes).toContain('text-title-3-semibold');
      expect(classes).toContain('text-text-accent');
      expect(classes).not.toContain('text-text-primary');
    });
  });

  describe('cardStyle', () => {
    test('builds elevated default card with BoardUI surface, border, and shadow', () => {
      const classes = cardStyle().split(' ');
      expect(classes).toContain('rounded-xl');
      expect(classes).toContain('bg-background-primary-default');
      expect(classes).toContain('border-separator-border');
      expect(classes).toContain('shadow-card');
      expect(classes).toContain('p-4');
      expect(classes).toContain('gap-6');
    });

    test('supports filled and outline variants with compact size and custom overrides', () => {
      const filled = cardStyle({ variant: 'filled', size: 'sm', class: 'rounded-2-5xl p-2' }).split(' ');
      expect(filled).toContain('bg-background-secondary-default');
      expect(filled).not.toContain('shadow-card');
      expect(filled).toContain('gap-3');
      expect(filled).toContain('p-2');
      expect(filled).not.toContain('p-3');
      expect(filled).toContain('rounded-2-5xl');
      expect(filled).not.toContain('rounded-xl');
    });
  });
});
