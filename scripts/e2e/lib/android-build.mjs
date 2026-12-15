import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream, existsSync } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SDK, javaHome } from './emulator.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const builtApk = (workDir) => join(workDir, 'app-release.apk');

/** Runs a build step with its output in `log`; a failure quotes what Gradle says went wrong. */
async function step(command, args, cwd, log, env) {
  const out = createWriteStream(log);
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let text = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      out.write(chunk);
      text = (text + chunk).slice(-200_000);
    });
  }
  const [code] = await once(child, 'close');
  out.end();
  if (code === 0) return;
  const at = text.indexOf('* What went wrong:');
  throw new Error(`${command} failed (${code}); see ${log}\n${(at < 0 ? text.slice(-1500) : text.slice(at, at + 1500)).trim()}`);
}

/**
 * The Release APK of this checkout for the emulator's processor: JavaScript
 * bundled in (no Metro), minified and at the speed users get, signed with the
 * template's debug key. `android/` is generated (`expo prebuild`) when it is
 * missing and otherwise built as it is, as `expo run:android` does.
 */
export async function buildApk(workDir) {
  const android = join(ROOT, 'android');
  const env = { ANDROID_HOME: SDK, JAVA_HOME: javaHome() };
  await mkdir(workDir, { recursive: true });
  if (!existsSync(join(android, 'gradlew'))) {
    console.log('Generating android/…');
    await step('npx', ['expo', 'prebuild', '--platform', 'android', '--no-install'], ROOT, join(workDir, 'prebuild.log'), { ...env, CI: '1' });
  }
  const log = join(workDir, 'build.log');
  console.log(`Building the Release APK (log: ${log})…`);
  await step(join(android, 'gradlew'), [':app:assembleRelease', `-PreactNativeArchitectures=${process.arch === 'arm64' ? 'arm64-v8a' : 'x86_64'}`, '--console=plain'], android, log, env);
  const built = join(android, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
  if (!existsSync(built)) throw new Error(`Gradle left no APK at ${built}`);
  // Kept apart: `pnpm android:release` writes to the same place.
  await copyFile(built, builtApk(workDir));
}
