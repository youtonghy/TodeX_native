import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from './shell.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const builtApp = (workDir) => join(workDir, 'derived', 'Build', 'Products', 'Release-iphonesimulator', 'TodeX.app');

/** Runs a build step with its output in `log`; a failure quotes the log's errors. */
async function step(command, args, cwd, log) {
  const out = createWriteStream(log);
  const child = spawn(command, args, { cwd, env: { ...process.env, LANG: 'en_US.UTF-8' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const errors = [];
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      out.write(chunk);
      for (const line of String(chunk).split('\n')) if (/\berror:/.test(line) && errors.length < 20) errors.push(line.trim());
    });
  }
  const [code] = await once(child, 'close');
  out.end();
  if (code !== 0) throw new Error([`${command} failed (${code}); see ${log}`, ...errors].join('\n'));
}

/**
 * The Release app for simulators from this checkout's `ios/`: JavaScript
 * bundled in (no Metro), at the speed users get. Signed ad hoc, since an app
 * with no signature at all cannot read the simulator's keychain, where the
 * backends' keys are.
 */
export async function buildApp(workDir) {
  const ios = join(ROOT, 'ios');
  // After an Xcode update its components wait for an administrator, and xcodebuild fails in less obvious ways.
  await run('xcodebuild', ['-checkFirstLaunchStatus']).catch(() => {
    throw new Error('Xcode has components to install first: open Xcode once, or run `sudo xcodebuild -runFirstLaunch`.');
  });
  await mkdir(workDir, { recursive: true });
  if (!existsSync(join(ios, 'Pods', 'Manifest.lock'))) {
    console.log('Installing pods…');
    await step('pod', ['install'], ios, join(workDir, 'pod-install.log'));
  }
  console.log(`Building the Release app for simulators (log: ${join(workDir, 'build.log')})…`);
  await step('xcodebuild', [
    'build',
    '-workspace', 'TodeX.xcworkspace',
    '-scheme', 'TodeX',
    '-configuration', 'Release',
    '-sdk', 'iphonesimulator',
    '-destination', 'generic/platform=iOS Simulator',
    '-derivedDataPath', join(workDir, 'derived'),
    `ARCHS=${process.arch === 'arm64' ? 'arm64' : 'x86_64'}`,
    'CODE_SIGN_IDENTITY=-',
    'DEVELOPMENT_TEAM=',
  ], ios, join(workDir, 'build.log'));
  const app = builtApp(workDir);
  if (!existsSync(app)) throw new Error(`xcodebuild left no app at ${app}`);
  return app;
}
