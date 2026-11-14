import { cx, sortCx } from './cx';

describe('cx', () => {
  it('merges conflicting utility classes with later classes winning', () => {
    expect(cx('px-2 py-1 text-sm', 'px-4 text-base')).toBe('py-1 px-4 text-base');
  });

  it('keeps BoardUI typography tokens separate from BoardUI text color classes', () => {
    expect(cx('text-body-regular text-text-secondary')).toBe('text-body-regular text-text-secondary');
    expect(cx('text-body-regular text-text-primary', 'text-title-2-semibold text-accent-600')).toBe(
      'text-title-2-semibold text-accent-600'
    );
  });

  it('deduplicates conflicting BoardUI typography scale classes', () => {
    expect(cx('text-caption-1-regular', 'text-body-semibold')).toBe('text-body-semibold');
  });

  it('ignores falsy inputs', () => {
    expect(cx('flex-row', false, null, undefined, ['gap-2', ['items-center']])).toBe('flex-row gap-2 items-center');
  });
});

describe('sortCx', () => {
  it('returns the class map unchanged', () => {
    const styles = { root: 'flex-row', label: 'text-body-medium' };
    expect(sortCx(styles)).toBe(styles);
  });
});
