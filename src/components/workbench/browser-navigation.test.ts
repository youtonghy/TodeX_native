import { browserNavigation, parseAddress } from './browser-navigation';
import { parsePickedMessage, pickerScript } from './browser-picker';

test('only listener pages, blank and inline pages load at the top level', () => {
  const local = (url: string) => url.startsWith('http://localhost:5173/');
  expect(browserNavigation('http://localhost:5173/a', true, local)).toBe('allow');
  expect(browserNavigation('about:blank', true, local)).toBe('allow');
  expect(browserNavigation('data:text/html;charset=utf-8,<p>x', true, local)).toBe('allow');
  expect(browserNavigation('http://127.0.0.1:8080/', true, local)).toBe('open');
  expect(browserNavigation('https://example.com/', true, local)).toBe('refuse');
  expect(browserNavigation('file:///etc/passwd', true, local)).toBe('refuse');
  expect(browserNavigation('https://example.com/embed', false, local)).toBe('allow');
});

test('the address bar takes loopback http(s) addresses', () => {
  expect(parseAddress(' localhost:5173/app ').toString()).toBe('http://localhost:5173/app');
  expect(parseAddress('https://127.0.0.1:8443').toString()).toBe('https://127.0.0.1:8443/');
  expect(() => parseAddress('ftp://localhost/')).toThrow('workbench.httpOnly');
  expect(() => parseAddress('https://example.com')).toThrow('workbench.loopbackOnly');
  expect(() => parseAddress('http://')).toThrow('workbench.invalidUrl');
});

test('picker messages are checked and trimmed', () => {
  expect(parsePickedMessage(JSON.stringify({ type: 'todex-picked', tag: 'button', id: 'save', text: '  Save \n now ' })))
    .toEqual({ tag: 'button', id: 'save', text: 'Save now' });
  expect(parsePickedMessage(JSON.stringify({ type: 'todex-picked', tag: '<img onerror>', id: '', text: '' }))).toBeNull();
  expect(parsePickedMessage(JSON.stringify({ type: 'other', tag: 'a' }))).toBeNull();
  expect(parsePickedMessage('not json')).toBeNull();
  expect(pickerScript({ hover: '#0af', selected: '#f00' })).toContain('"#0af"');
  expect(pickerScript(null)).toContain('stop()');
});
