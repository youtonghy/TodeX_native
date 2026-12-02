import { formatUsageTokens } from './format';

const intl = (locale: string, value: number) => new Intl.NumberFormat(locale, {
  notation: value >= 10_000 ? 'compact' : 'standard',
  maximumFractionDigits: 1,
}).format(value);

// Node's ICU is the desktop's formatter; the hand-written one must write the same.
test.each(['en', 'zh-CN', 'ja', 'ko'])('home token counts read as the desktop writes them (%s)', (locale) => {
  for (const value of [0, 7, 999, 1_000, 9_532, 9_999, 10_000, 12_345, 99_999, 123_456, 999_949, 999_960, 1_234_567, 99_999_999, 123_456_789, 4_560_000_000]) {
    expect(formatUsageTokens(value, locale)).toBe(intl(locale, value));
  }
});
