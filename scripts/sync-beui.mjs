#!/usr/bin/env node
// Pulls beUI Pro React Native items into src/components/beui/.
//
// The shadcn CLI resolves these items too, but it writes them to the project
// root and installs their native dependencies unpinned (`pnpm add
// react-native-reanimated`), which breaks the Expo SDK pins. This script uses
// the same registries from components.json and the same BEUI_PRO_TOKEN
// (environment, else .env.local), keeps the registry's folder layout under
// src/components/beui/ (beui/ for the shared kit, premium/ for blocks, whose
// relative imports depend on it), and only checks dependencies.
//
//   node scripts/sync-beui.mjs [--kit] [--overwrite] [--dry-run] <slug>...
//
// `--kit` writes only the shared kit (src/beui/**) of the given items, which is
// how the kit itself is pulled: no registry item holds it alone. Text classes
// are rewritten to TodeX's type (the system font with weight classes, see
// global.css): `font-sans-medium` becomes `font-medium` and plain
// `font-sans` goes, since TodeX defines no `--font-sans` family. Existing files
// are kept unless --overwrite; files carrying `// TodeX:` edits are listed so
// the edits can be reapplied.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const root = join(dirname(new URL(import.meta.url).pathname), '..');
const outDir = join(root, 'src/components/beui');

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const slugs = args.filter((a) => !a.startsWith('--'));
if (slugs.length === 0) {
  console.error('usage: node scripts/sync-beui.mjs [--kit] [--overwrite] [--dry-run] <slug>...');
  process.exit(2);
}

function readToken() {
  if (process.env.BEUI_PRO_TOKEN) return process.env.BEUI_PRO_TOKEN;
  const envFile = join(root, '.env.local');
  if (existsSync(envFile)) {
    const line = readFileSync(envFile, 'utf8')
      .split('\n')
      .find((l) => l.startsWith('BEUI_PRO_TOKEN='));
    if (line) return line.slice('BEUI_PRO_TOKEN='.length).trim();
  }
  throw new Error('BEUI_PRO_TOKEN is not set (environment or .env.local).');
}

const token = readToken();
const registries = JSON.parse(readFileSync(join(root, 'components.json'), 'utf8')).registries;

function resolve(address) {
  const [scope, name] = address.startsWith('@') ? address.split('/') : ['@beui-pro', address];
  const entry = registries[scope];
  if (!entry) throw new Error(`No registry ${scope} in components.json.`);
  const { url, headers = {} } = typeof entry === 'string' ? { url: entry } : entry;
  const expanded = Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [k, v.replace('${BEUI_PRO_TOKEN}', token)]),
  );
  return { url: url.replace('{name}', name), headers: expanded };
}

async function fetchItem(address) {
  const { url, headers } = resolve(address);
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`${address}: HTTP ${res.status}`);
  return res.json();
}

/** TodeX's type: the system font with weight classes (global.css defines no font-sans family). */
function adapt(content) {
  return content
    .replace(/\bfont-sans-(medium|semibold|bold)\b/g, 'font-$1')
    .replace(/ ?\bfont-sans\b(?!-)/g, '');
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const installed = { ...pkg.dependencies, ...pkg.devDependencies };
const missing = new Set();
const kept = [];
let written = 0;

for (const slug of slugs) {
  const item = await fetchItem(slug);
  for (const dep of item.dependencies ?? []) {
    const name = dep.replace(/(?<=.)@.*$/, '');
    if (!installed[name]) missing.add(name);
  }
  for (const file of item.files ?? []) {
    if (!file.path.startsWith('src/')) throw new Error(`${slug}: unexpected path ${file.path}`);
    const rel = file.path.slice('src/'.length);
    if (flags.has('--kit') && !rel.startsWith('beui/')) continue;
    const dest = join(outDir, rel);
    const content = adapt(file.content);
    if (existsSync(dest)) {
      const current = readFileSync(dest, 'utf8');
      if (current === content) continue;
      if (!flags.has('--overwrite')) {
        kept.push(rel + (current.includes('TodeX:') ? ' (has TodeX: edits)' : ''));
        continue;
      }
    }
    if (!flags.has('--dry-run')) {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content);
    }
    written += 1;
    console.log(`${flags.has('--dry-run') ? 'would write' : 'wrote'} ${rel}`);
  }
}

if (kept.length) console.log(`\nKept ${kept.length} differing files (use --overwrite):\n  ${kept.join('\n  ')}`);
console.log(`\n${written} file(s) ${flags.has('--dry-run') ? 'to write' : 'written'}.`);
if (missing.size) {
  console.log(`\nNot in package.json, add with \`npx expo install\`: ${[...missing].join(', ')}`);
  process.exitCode = 1;
}
