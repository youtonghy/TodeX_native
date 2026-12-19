// Builds src/platform/terminal-html.ts: the workbench terminal's page, with
// xterm.js, its stylesheet and the fit and search addons inlined so the WebView needs no
// network. Run after upgrading @xterm/*:  node scripts/build-terminal-html.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const read = (specifier) => readFileSync(require.resolve(specifier), 'utf8');
// A literal `</script` inside inlined code would end the script element early.
const inlineScript = (code) => code.replace(/<\/script/gi, '<\\/script');
const version = (name) => JSON.parse(readFileSync(require.resolve(`${name}/package.json`), 'utf8')).version;

const page = `
const send = (message) => {
  const text = JSON.stringify(message);
  if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(text);
  else window.parent.postMessage(text, '*');
};
const term = new Terminal({
  allowProposedApi: false,
  convertEol: false,
  cursorBlink: true,
  fontFamily: 'Menlo, "SF Mono", "Roboto Mono", monospace',
  fontSize: 13,
  scrollback: 5000,
});
const fit = new FitAddon.FitAddon();
term.loadAddon(fit);
const search = new SearchAddon.SearchAddon();
term.loadAddon(search);
term.open(document.getElementById('terminal'));
term.onData((data) => send({ type: 'input', data }));
term.onBinary((data) => send({ type: 'input', data }));
// The tab title follows the program's (OSC 0 / 2), as on the desktop.
term.onTitleChange((title) => send({ type: 'title', title }));
// Shell integration and program notices (the desktop's XtermTerminal): OSC 7
// directory, OSC 9 notices and 9;4 progress, OSC 52 clipboard writes, OSC 133
// prompt marks and OSC 777 notices go to the app as they are, which parses
// them (@todex/protocol/terminalText) and decides what to tell the user.
// Output written again from the kept stream (a reset) is marked as a replay,
// so old commands and clipboard writes are not announced a second time.
let replaying = 0;
for (const ident of [7, 9, 52, 133, 777]) {
  term.parser.registerOscHandler(ident, (data) => {
    send({ type: 'osc', ident, data, replay: replaying > 0 });
    return true;
  });
}
term.onBell(() => { if (!replaying) send({ type: 'bell' }); });
// Find (the desktop's find bar): the app sends the query, the page answers with the match count.
const SEARCH_DECORATIONS = {
  matchBackground: '#7a5c00', matchOverviewRuler: '#d4a72c',
  activeMatchBackground: '#d4a72c', activeMatchColorOverviewRuler: '#ffd33d',
};
search.onDidChangeResults((event) => send({ type: 'findResult', index: event.resultIndex, count: event.resultCount }));
// Paths and web addresses in the output open on a tap: files in the Files tab, addresses in the browser.
// Inside this template literal a regex's backslashes are doubled, so the page gets them single.
const LINK = /https?:\\/\\/[^\\s"'<>()]+|(?:~|\\.{1,2})?\\/[\\w.@+-][\\w.@+\\/-]*(?::\\d+(?::\\d+)?)?|[\\w.@+-]+\\/[\\w.@+\\/-]*\\.\\w+(?::\\d+(?::\\d+)?)?/g;
term.registerLinkProvider({
  provideLinks(y, callback) {
    const line = term.buffer.active.getLine(y - 1);
    if (!line) { callback(undefined); return; }
    const text = line.translateToString(true);
    const links = [];
    for (const match of text.matchAll(LINK)) {
      const value = match[0].replace(/[.,;:]+$/, '');
      if (value.length < 2) continue;
      const url = /^https?:/.test(value);
      links.push({
        text: value,
        range: { start: { x: match.index + 1, y }, end: { x: match.index + value.length, y } },
        activate: () => send(url ? { type: 'openUrl', url: value } : { type: 'openPath', path: value }),
      });
    }
    callback(links.length ? links : undefined);
  },
});
// Hardware keyboard shortcuts, after the desktop's XtermTerminal: Cmd on
// Apple devices, Ctrl+Shift elsewhere. Copying and clearing go to the app,
// since this page has no clipboard access (about:blank, a sandboxed iframe).
const APPLE = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
const copySelection = () => {
  const text = term.getSelection();
  if (text) send({ type: 'copy', text });
};
term.attachCustomKeyEventHandler((event) => {
  // xterm sends a plain space from keypress, which iPadOS does not dispatch
  // for a hardware space (its insertText input is ignored after a keydown),
  // so space is sent here and its keypress skipped. Not while an input method
  // composes: there space picks a candidate.
  if (event.key === ' ' && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing && event.keyCode !== 229) {
    if (event.type === 'keydown') {
      term.input(' ');
      event.preventDefault();
    }
    return event.type === 'keyup';
  }
  if (event.type !== 'keydown') return true;
  const mod = APPLE ? event.metaKey && !event.ctrlKey : event.ctrlKey && event.shiftKey && !event.metaKey;
  const key = event.key.toLowerCase();
  if (mod && key === 'c') {
    copySelection();
    event.preventDefault();
    return false;
  }
  // Ctrl+C copies a selection; without one it interrupts as usual.
  if (!APPLE && event.ctrlKey && !event.shiftKey && !event.altKey && key === 'c' && term.hasSelection()) {
    copySelection();
    term.clearSelection();
    event.preventDefault();
    return false;
  }
  // The system turns the paste key into a paste event (handled below).
  if (mod && key === 'v') return false;
  if (mod && key === 'a') {
    term.selectAll();
    event.preventDefault();
    return false;
  }
  if (mod && key === 'k') {
    send({ type: 'clear' });
    event.preventDefault();
    return false;
  }
  return true;
});
// Every paste (the paste key, the system's edit menu) goes to the app first,
// which sanitizes it and asks before a multi-line paste the shell would run
// line by line (the desktop's XtermTerminal, @todex/protocol/terminalText),
// then sends it back as a 'paste' message. The capture listener runs before
// xterm's own on its textarea.
const offerPaste = (text) => {
  if (text) send({ type: 'paste', text, bracketed: term.modes.bracketedPasteMode });
};
window.addEventListener('paste', (event) => {
  event.preventDefault();
  event.stopImmediatePropagation();
  offerPaste(event.clipboardData ? event.clipboardData.getData('text/plain') : '');
}, true);
let size = { rows: 0, cols: 0 };
let resizeTimer = 0;
let refitFrame = 0;
const emitResize = (immediate) => {
  if (term.rows === size.rows && term.cols === size.cols) return;
  const sendNow = () => {
    if (term.rows === size.rows && term.cols === size.cols) return;
    size = { rows: term.rows, cols: term.cols };
    send({ type: 'resize', rows: term.rows, cols: term.cols });
  };
  if (immediate) {
    if (resizeTimer) { clearTimeout(resizeTimer); resizeTimer = 0; }
    sendNow();
    return;
  }
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    resizeTimer = 0;
    sendNow();
  }, 60);
};
const refit = (immediate) => {
  const buf = term.buffer.active;
  const atBottom = buf.viewportY >= buf.baseY;
  try { fit.fit(); } catch (error) { return; }
  if (atBottom) term.scrollToBottom();
  emitResize(immediate);
};
const scheduleRefit = () => {
  if (refitFrame) return;
  refitFrame = requestAnimationFrame(() => {
    refitFrame = 0;
    refit(false);
  });
};
new ResizeObserver(scheduleRefit).observe(document.body);
const handle = (raw) => {
  let message;
  try { message = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (error) { return; }
  if (!message || typeof message !== 'object') return;
  if (message.type === 'write') term.write(message.data);
  else if (message.type === 'init') {
    if (message.theme) {
      term.options.theme = message.theme;
      document.body.style.background = message.theme.background;
    }
    if (typeof message.fontSize === 'number') term.options.fontSize = message.fontSize;
    if (message.cursorStyle === 'block' || message.cursorStyle === 'bar' || message.cursorStyle === 'underline') {
      term.options.cursorStyle = message.cursorStyle;
    }
    refit(true);
    replaying += 1;
    term.reset();
    term.write(typeof message.data === 'string' ? message.data : '', () => { replaying -= 1; });
  }
  else if (message.type === 'reset') {
    replaying += 1;
    term.reset();
    term.write(message.data, () => { replaying -= 1; });
  }
  else if (message.type === 'focus') term.focus();
  else if (message.type === 'blur') term.blur();
  else if (message.type === 'find') {
    const options = { decorations: SEARCH_DECORATIONS };
    if (!message.query) { search.clearDecorations(); term.clearSelection(); send({ type: 'findResult', index: -1, count: 0 }); }
    else if (message.direction === 'previous') search.findPrevious(message.query, options);
    else search.findNext(message.query, { ...options, incremental: message.incremental === true });
  }
  else if (message.type === 'fontSize' && typeof message.size === 'number') { term.options.fontSize = message.size; refit(true); }
  else if (message.type === 'cursorStyle' && (message.style === 'block' || message.style === 'bar' || message.style === 'underline')) term.options.cursorStyle = message.style;
  // The app's paste action: checked like a keyboard paste.
  else if (message.type === 'offerPaste' && typeof message.text === 'string') offerPaste(message.text);
  // A paste the app sanitized (and the user confirmed, when it asked).
  else if (message.type === 'paste' && typeof message.text === 'string') { term.paste(message.text); term.focus(); }
  else if (message.type === 'theme') {
    term.options.theme = message.theme;
    document.body.style.background = message.theme.background;
    refit(true);
  }
};
window.addEventListener('message', (event) => handle(event.data));
document.addEventListener('message', (event) => handle(event.data));
refit(true);
send({ type: 'ready', rows: term.rows, cols: term.cols });
`;

const html = `<!doctype html>
<html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<style>${read('@xterm/xterm/css/xterm.css')}
html, body { margin: 0; height: 100%; overflow: hidden; }
#terminal { position: absolute; inset: 4px 0 0 6px; }
</style></head>
<body><div id="terminal"></div>
<script>${inlineScript(read('@xterm/xterm/lib/xterm.js'))}</script>
<script>${inlineScript(read('@xterm/addon-fit/lib/addon-fit.js'))}</script>
<script>${inlineScript(read('@xterm/addon-search/lib/addon-search.js'))}</script>
<script>${inlineScript(page)}</script>
</body></html>`;

const output = `// Generated by scripts/build-terminal-html.mjs from @xterm/xterm ${version('@xterm/xterm')}, @xterm/addon-fit ${version('@xterm/addon-fit')} and @xterm/addon-search ${version('@xterm/addon-search')}; do not edit.
/* eslint-disable */
export const TERMINAL_HTML: string = ${JSON.stringify(html)};
`;
writeFileSync(join(root, 'src/platform/terminal-html.ts'), output);
console.log(`terminal-html.ts: ${(output.length / 1024).toFixed(0)} KiB`);
