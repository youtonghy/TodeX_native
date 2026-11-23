import { TERMINAL_HTML } from './terminal-html';

// The page script is written inside a template literal in scripts/build-terminal-html.mjs, where
// an undoubled backslash silently disappears; a syntax error leaves every terminal blank.
test('every inline script of the terminal page compiles', () => {
  const scripts = [...TERMINAL_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) expect(() => new Function(script)).not.toThrow();
});

test('the link pattern keeps its escapes', () => {
  expect(TERMINAL_HTML).toContain('const LINK = /https?:\\/\\/[^\\s');
});
