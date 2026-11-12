import { cliSections } from './cliSections';

test('a CLI page has the desktop tabs for its CLI', () => {
  expect(cliSections('claude-code', true)).toEqual(['form', 'env', 'capabilities', 'accounts', 'cleanup', 'instructions', 'raw']);
  expect(cliSections('codex', true)).toEqual(['form', 'env', 'capabilities', 'accounts', 'cleanup', 'instructions', 'raw']);
  expect(cliSections('pi', true)).toEqual(['form', 'plugins', 'mcp', 'capabilities', 'accounts', 'cleanup', 'instructions', 'raw']);
  expect(cliSections('deepseek-harness', true)).toEqual(['plugins', 'capabilities', 'accounts', 'instructions', 'raw']);
  expect(cliSections('omp', true)).toEqual(['plugins', 'capabilities', 'accounts', 'cleanup']);
  expect(cliSections('grok-build', true)).toEqual(['capabilities', 'accounts', 'cleanup']);
  expect(cliSections('opencode', true)).toEqual(['capabilities', 'accounts']);
  expect(cliSections('devin', true)).toEqual(['capabilities', 'cleanup']);
  expect(cliSections('antigravity', true)).toEqual(['capabilities']);
  // An agent the backend does not offer has no skills or MCPs to show.
  expect(cliSections('antigravity', false)).toEqual([]);
});
