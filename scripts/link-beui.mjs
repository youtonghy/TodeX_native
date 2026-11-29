#!/usr/bin/env node
// Links ../todex-beui/node_modules to this checkout's node_modules.
//
// beUI's source lives in the private sibling checkout ../todex-beui (imported
// as `@todex/beui/*`) and has no dependencies of its own: its imports of
// React, Reanimated, Uniwind and friends must find this app's packages.
// Metro and Jest are pointed at them directly (metro.config.js, Jest's
// `moduleDirectories`); TypeScript and editors only resolve packages from a
// file's own ancestors, hence this link. It runs after `pnpm install` and
// before `pnpm typecheck`, so it follows the checkout (or worktree) used last.

import { existsSync, lstatSync, readlinkSync, symlinkSync, unlinkSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const root = resolve(dirname(new URL(import.meta.url).pathname), '..');
const beui = resolve(root, '../todex-beui');
const link = join(beui, 'node_modules');
const target = relative(beui, join(root, 'node_modules'));

if (!existsSync(beui)) {
  console.warn('link-beui: ../todex-beui is missing; clone git@github.com:youtonghy/todex-beui.git next to this repository.');
  process.exit(0);
}

let stat = null;
try {
  stat = lstatSync(link);
} catch {
  // No link yet.
}
if (stat && !stat.isSymbolicLink()) {
  console.error(`link-beui: ${link} is a real directory; remove it so it can link to this app's node_modules.`);
  process.exit(1);
}
if (stat) {
  if (readlinkSync(link) === target) process.exit(0);
  unlinkSync(link);
}
// Windows links directories as junctions, which take an absolute target.
if (process.platform === 'win32') symlinkSync(join(root, 'node_modules'), link, 'junction');
else symlinkSync(target, link, 'dir');
