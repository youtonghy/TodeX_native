import { isVersionMismatch } from './version';

test('releases that differ mismatch; development builds never do', () => {
  expect(isVersionMismatch('1.4.0', 'v1.4.0')).toBe(false);
  expect(isVersionMismatch('1.4.0', '1.5.0')).toBe(true);
  expect(isVersionMismatch('', '1.5.0')).toBe(false);
  expect(isVersionMismatch('1.4.0', 'dev-0.0.0')).toBe(false);
  expect(isVersionMismatch(undefined, '1.5.0')).toBe(false);
});
