// End-to-end checks of the Android app on Android Studio's Pixel emulators:
//
//   pnpm e2e:android --build                 # build the APK, then every flow on a Pixel 10 Pro
//   pnpm e2e:android --device all            # and on a Pixel Tablet and a Pixel 10 Pro Fold
//   pnpm e2e:android --only chat --show
//   pnpm e2e:android --list
//
// The flows are the iOS suite's (`flows/`). Each device kind has a virtual
// device of its own (`TodeX E2E …`, listed in Android Studio's Device Manager
// like any other), wiped at the start of a run, and a throwaway backend
// (`scripts/demo-backend.mjs`) whose agent is a fixture: nothing of this
// computer's other emulators, phones, backends or agent accounts is touched.
// docs/e2e-testing.md has the requirements and how to write a flow.
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { flows } from './flows/index.mjs';
import { AndroidApp } from './lib/android-app.mjs';
import { buildApk, builtApk } from './lib/android-build.mjs';
import { AndroidUi } from './lib/android-ui.mjs';
import { ADB, DEVICES, EMULATOR, Emulator } from './lib/emulator.mjs';
import { runSuite } from './lib/runner.mjs';
import { ScreenReader, buildReader } from './lib/screen-reader.mjs';
import { LOCALES, translator } from './lib/strings.mjs';

/** What Android calls each of the app's locales. */
const LANGUAGES = { en: 'en-US', 'zh-CN': 'zh-Hans-CN', ja: 'ja-JP', ko: 'ko-KR' };

const USAGE = `Usage: pnpm e2e:android [options]

  --device <kind>   ${Object.keys(DEVICES).join(', ')} or all; repeatable (default: phone)
  --only <name>     only flows whose name contains this; repeatable (the setup flow always runs)
  --build           build the Release APK first
  --app <path>      test this APK instead of the last --build
  --locale <id>     ${LOCALES.join(', ')} (default: en)
  --video           record every flow (default: screenshots only)
  --show            show the emulator's window
  --keep            leave the emulators and the demo backends running
  --list            list the flows
`;

function fail(message) {
  console.error(message);
  process.exit(2);
}

function options() {
  try {
    return parseArgs({
      options: {
        device: { type: 'string', multiple: true, default: ['phone'] },
        only: { type: 'string', multiple: true, default: [] },
        app: { type: 'string' },
        locale: { type: 'string', default: 'en' },
        build: { type: 'boolean', default: false },
        video: { type: 'boolean', default: false },
        show: { type: 'boolean', default: false },
        keep: { type: 'boolean', default: false },
        list: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }).values;
  } catch (error) {
    return fail(`${error.message}\n\n${USAGE}`);
  }
}

const args = options();
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}
if (args.list) {
  for (const flow of flows) {
    const kinds = Object.keys(DEVICES).filter((kind) => !flow.devices || flow.devices.includes(kind));
    if (kinds.length) console.log(`${flow.name.padEnd(20)} ${kinds.join(', ').padEnd(20)} ${flow.title}`);
  }
  process.exit(0);
}
const kinds = args.device.includes('all') ? Object.keys(DEVICES) : [...new Set(args.device)];
for (const kind of kinds) if (!DEVICES[kind]) fail(`Unknown device "${kind}".\n\n${USAGE}`);
if (!LOCALES.includes(args.locale)) fail(`Unknown locale "${args.locale}".\n\n${USAGE}`);
for (const name of args.only) {
  const runs = (flow) => flow.name.includes(name) && (!flow.devices || flow.devices.some((kind) => kinds.includes(kind)));
  if (!flows.some(runs)) fail(`No flow on ${kinds.join(', ')} matches "${name}": see --list.`);
}
const picked = flows.filter((flow) => flow.setup || !args.only.length || args.only.some((name) => flow.name.includes(name)));

// Apart from the iOS suite's directory, so the two can run side by side.
const workDir = resolve(process.env.TODEX_E2E_DIR ?? '/tmp/todex-e2e-android');
const startedAt = new Date();
const apk = resolve(args.app ?? builtApk(workDir));

const platform = {
  async acquire(kind) {
    const device = await Emulator.acquire(kind);
    if (device) Object.assign(device, { window: args.show, log: join(workDir, `emulator-${kind}.log`) });
    return device;
  },
  missing: () => 'no system image of Android 13 or later is installed; add a Google Play one in Android Studio → Settings → Languages & Frameworks → Android SDK.',
  async connect({ device, backend, locale }) {
    await device.forward(Number(new URL(backend.url).port));
    return new AndroidApp({ sim: device, ui: new AndroidUi(device, new ScreenReader(device.serial, await buildReader(workDir))), backend, t: translator(locale), locale });
  },
  async disconnect({ ui }) {
    await ui.usbKeyboard.unplug();
    await ui.reader.stop();
  },
};

try {
  for (const [tool, name] of [[ADB, 'Android SDK Platform-Tools'], [EMULATOR, 'Android Emulator']]) {
    if (!existsSync(tool)) fail(`No ${tool}: install "${name}" in Android Studio → Settings → Languages & Frameworks → Android SDK → SDK Tools, or set ANDROID_HOME.`);
  }
  await mkdir(workDir, { recursive: true });
  if (args.build) await buildApk(workDir);
  if (!existsSync(apk)) fail(`No APK at ${apk}: run with --build first.`);
  const failed = await runSuite(platform, {
    flows: picked,
    kinds,
    app: apk,
    locale: args.locale,
    language: LANGUAGES[args.locale],
    workDir,
    runDir: join(workDir, 'runs', startedAt.toISOString().replace(/[:.]/g, '-')),
    startedAt,
    video: args.video,
    keep: args.keep,
  });
  process.exitCode = failed ? 1 : 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
