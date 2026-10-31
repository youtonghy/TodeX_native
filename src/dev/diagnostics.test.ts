import '../platform/polyfills';
import { runDiagnostics } from './diagnostics';

test('every runtime check and shared vector passes', () => {
  const failures = runDiagnostics().filter((result) => !result.ok);
  expect(failures).toEqual([]);
});
