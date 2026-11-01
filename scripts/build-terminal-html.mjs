// Builds src/platform/terminal-html.ts: the workbench terminal's page, with
// xterm.js, its stylesheet and the fit addon inlined so the WebView needs no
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
term.open(document.getElementById('terminal'));
term.onData((data) => send({ type: 'input', data }));
term.onBinary((data) => send({ type: 'input', data }));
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
  // The system turns the paste key into a paste event, which xterm handles.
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
let size = { rows: 0, cols: 0 };
const refit = () => {
  try { fit.fit(); } catch (error) { return; }
  if (term.rows !== size.rows || term.cols !== size.cols) {
    size = { rows: term.rows, cols: term.cols };
    send({ type: 'resize', rows: term.rows, cols: term.cols });
  }
};
new ResizeObserver(refit).observe(document.body);
const handle = (raw) => {
  let message;
  try { message = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (error) { return; }
  if (!message || typeof message !== 'object') return;
  if (message.type === 'write') term.write(message.data);
  else if (message.type === 'reset') { term.reset(); term.write(message.data); }
  else if (message.type === 'focus') term.focus();
  else if (message.type === 'blur') term.blur();
  else if (message.type === 'theme') {
    term.options.theme = message.theme;
    document.body.style.background = message.theme.background;
    refit();
  }
};
window.addEventListener('message', (event) => handle(event.data));
document.addEventListener('message', (event) => handle(event.data));
refit();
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
<script>${inlineScript(page)}</script>
</body></html>`;

const output = `// Generated by scripts/build-terminal-html.mjs from @xterm/xterm ${version('@xterm/xterm')} and @xterm/addon-fit ${version('@xterm/addon-fit')}; do not edit.
/* eslint-disable */
export const TERMINAL_HTML: string = ${JSON.stringify(html)};
`;
writeFileSync(join(root, 'src/platform/terminal-html.ts'), output);
console.log(`terminal-html.ts: ${(output.length / 1024).toFixed(0)} KiB`);
