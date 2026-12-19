// Builds src/components/icon-data.ts: the app's line icons, drawn by
// components/icon.tsx with react-native-svg in beUI's stroke style. The
// shapes come from lucide-static (ISC), only the ones TodeX names below, so
// the app ships no icon font. Names are TodeX's (they started as the
// Ionicons names the app used); add one here, then run:
//   node scripts/build-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'package.json'));
const nodes = JSON.parse(readFileSync(require.resolve('lucide-static/icon-nodes.json'), 'utf8'));
const version = JSON.parse(readFileSync(require.resolve('lucide-static/package.json'), 'utf8')).version;

/** TodeX icon name → lucide icon. */
const ICONS = {
  accessibility: 'accessibility',
  add: 'plus',
  'albums-outline': 'panels-top-left',
  'alert-circle-outline': 'circle-exclamation-point',
  'apps-outline': 'layout-grid',
  'arrow-down': 'arrow-down',
  'arrow-forward': 'arrow-right',
  'arrow-up': 'arrow-up',
  'arrow-up-circle-outline': 'circle-arrow-up',
  attach: 'paperclip',
  'book-outline': 'book-open',
  'briefcase-outline': 'briefcase',
  'browsers-outline': 'panel-left',
  'bug-outline': 'bug',
  calendar: 'calendar',
  'camera-outline': 'camera',
  'calendar-outline': 'calendar',
  'chatbox-ellipses-outline': 'message-square-more',
  'chatbubble-outline': 'message-circle',
  'chatbubbles-outline': 'messages-square',
  checkbox: 'square-check',
  'checkbox-outline': 'square-check',
  checkmark: 'check',
  'checkmark-circle': 'circle-check',
  'checkmark-circle-outline': 'circle-check',
  'chevron-back': 'chevron-left',
  'chevron-down': 'chevron-down',
  'chevron-double-down': 'chevrons-down',
  'chevron-forward': 'chevron-right',
  'chevron-up': 'chevron-up',
  clipboard: 'clipboard',
  'clipboard-outline': 'clipboard',
  close: 'x',
  'close-circle': 'circle-x',
  cloud: 'cloud',
  'cloud-outline': 'cloud',
  'cloud-upload-outline': 'cloud-upload',
  code: 'code',
  'code-slash-outline': 'code-xml',
  'code-working-outline': 'braces',
  'color-palette-outline': 'palette',
  'construct-outline': 'wrench',
  'contrast-outline': 'contrast',
  'copy-outline': 'copy',
  create: 'square-pen',
  'create-outline': 'square-pen',
  'desktop-outline': 'monitor',
  'document-outline': 'file',
  'document-text-outline': 'file-text',
  'download-outline': 'download',
  'ellipse-outline': 'circle',
  'ellipsis-horizontal': 'ellipsis',
  'extension-puzzle-outline': 'puzzle',
  'eye-off-outline': 'eye-off',
  'eye-outline': 'eye',
  'flash-outline': 'zap',
  'flask-outline': 'flask-conical',
  'folder-open': 'folder-open',
  'folder-open-outline': 'folder-open',
  'folder-outline': 'folder',
  'funnel-outline': 'funnel',
  'game-controller-outline': 'gamepad-2',
  'git-branch-outline': 'git-branch',
  'git-commit-outline': 'git-commit-horizontal',
  'git-compare-outline': 'git-compare',
  'git-merge-outline': 'git-merge',
  'git-network-outline': 'git-fork',
  'git-pull-request-outline': 'git-pull-request',
  globe: 'globe',
  'globe-outline': 'globe',
  'grip-vertical': 'grip-vertical',
  'hand-left-outline': 'hand',
  'hardware-chip-outline': 'cpu',
  help: 'circle-question-mark',
  home: 'house',
  'home-outline': 'house',
  image: 'image',
  'images-outline': 'images',
  'issue-outline': 'circle-dot',
  'information-circle': 'info',
  'information-circle-outline': 'info',
  'key-outline': 'key',
  'mic-outline': 'mic',
  'keyboard-hide': 'keyboard-off',
  'keyboard-outline': 'keyboard',
  language: 'languages',
  'language-outline': 'languages',
  'layers-outline': 'layers',
  link: 'link',
  'link-outline': 'link',
  'list-outline': 'list',
  'lock-closed-outline': 'lock',
  moon: 'moon',
  'navigate-outline': 'navigation',
  notifications: 'bell',
  'notifications-outline': 'bell',
  open: 'external-link',
  'open-outline': 'external-link',
  'options-outline': 'sliders-horizontal',
  'people-outline': 'users',
  'person-outline': 'user',
  'phone-portrait-outline': 'smartphone',
  pin: 'pin',
  'play-circle-outline': 'circle-play',
  'pin-outline': 'pin',
  'pricetag-outline': 'tag',
  'pricetags-outline': 'tags',
  'pulse-outline': 'activity',
  push: 'arrow-up-from-line',
  'qr-code-outline': 'qr-code',
  'quote-outline': 'text-quote',
  radio: 'radio',
  'radio-button-off': 'circle',
  'radio-button-on': 'circle-dot',
  'radio-outline': 'radio',
  refresh: 'refresh-cw',
  remove: 'minus',
  'return-up-back-outline': 'undo-2',
  'rocket-outline': 'rocket',
  'scan-outline': 'scan',
  search: 'search',
  'server-outline': 'server',
  'settings-outline': 'settings',
  'share-outline': 'share',
  'shield-checkmark': 'shield-check',
  'shield-checkmark-outline': 'shield-check',
  'shield-outline': 'shield',
  'sparkles-outline': 'sparkles',
  'square-outline': 'square',
  star: 'star',
  'stats-chart-outline': 'chart-column',
  'star-outline': 'star',
  stop: 'square',
  'stop-circle-outline': 'circle-stop',
  'swap-vertical-outline': 'arrow-up-down',
  terminal: 'terminal',
  'terminal-outline': 'square-terminal',
  text: 'type',
  'text-outline': 'type',
  'time-outline': 'clock',
  'timer-outline': 'timer',
  'trash-bin-outline': 'trash',
  'trash-outline': 'trash',
  'unlink-outline': 'unlink',
  'upload-outline': 'upload',
  warning: 'triangle-exclamation-point',
  'warning-outline': 'triangle-exclamation-point',
};

/**
 * Shapes lucide no longer ships: brand marks, drawn in lucide's line style
 * (the GitHub mark is lucide's own former \`github\` icon, ISC).
 */
const CUSTOM = {
  'logo-github': [
    ['path', { d: 'M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 3.5c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4' }],
    ['path', { d: 'M9 18c-4.51 2-5-2-7-2' }],
  ],
};

const missing = Object.entries(ICONS).filter(([, lucide]) => !nodes[lucide]);
if (missing.length) throw new Error(`Not in lucide-static ${version}: ${missing.map(([name, lucide]) => `${name} → ${lucide}`).join(', ')}`);

// Each node is [element, attributes] (path, circle, rect, line, polyline,
// polygon, ellipse); lucide's own `key` attributes go.
const clean = (list) => list.map(([tag, attrs]) => {
  const { key: _key, ...rest } = attrs;
  return [tag, rest];
});
const shapes = { ...Object.fromEntries(Object.entries(ICONS).map(([name, lucide]) => [name, clean(nodes[lucide])])), ...CUSTOM };
const names = Object.keys(shapes).sort();
const entries = names.map((name) => `  ${JSON.stringify(name)}: ${JSON.stringify(shapes[name])},`);
writeFileSync(join(root, 'src/components/icon-data.ts'), `// Generated by scripts/build-icons.mjs from lucide-static ${version} (ISC). Do not edit by hand.

/** One SVG element of a 24 × 24 line icon: path, circle, rect, line, polyline, polygon or ellipse. */
export type IconNode = readonly [tag: string, attributes: Readonly<Record<string, string>>];

export type IconName =
${names.map((name) => `  | ${JSON.stringify(name)}`).join('\n')};

export const ICON_NODES: Readonly<Record<IconName, readonly IconNode[]>> = {
${entries.join('\n')}
};
`);
console.log(`wrote ${names.length} icons from lucide-static ${version}`);
