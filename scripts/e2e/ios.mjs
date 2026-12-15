// End-to-end checks of the iOS and iPadOS app on Device Hub's simulators:
//
//   pnpm e2e:ios --build                 # build the app, then every flow on an iPhone and an iPad
//   pnpm e2e:ios --device ipad --only chat
//   pnpm e2e:ios --list
//
// Each device kind has a simulator of its own (`TodeX E2E …`, listed in Device
// Hub like any other), erased at the start of a run, and a throwaway backend
// (`scripts/demo-backend.mjs`) whose agent is a fixture: nothing of this Mac's
// other simulators, backends or agent accounts is touched. docs/e2e-testing.md
// has the requirements and how to write a flow.
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { flows } from './flows/index.mjs';
import { AppContext } from './lib/app.mjs';
import { AxeServer } from './lib/axe.mjs';
import { buildApp, builtApp } from './lib/build.mjs';
import { runSuite } from './lib/runner.mjs';
import { run } from './lib/shell.mjs';
import { DEVICES, Simulator } from './lib/simulator.mjs';
import { LOCALES, systemLanguage, translator } from './lib/strings.mjs';
import { Ui } from './lib/ui.mjs';

const USAGE = `Usage: pnpm e2e:ios [options]

  --device <kind>   ${Object.keys(DEVICES).join(', ')} or all; repeatable (default: iphone and ipad)
  --only <name>     only flows whose name contains this; repeatable (the setup flow always runs)
  --build           build the Release simulator app first
  --app <path>      test this .app instead of the last --build
  --locale <id>     ${LOCALES.join(', ')} (default: en)
  --video           record every flow, on the screen it starts on (default: screenshots only)
  --show            bring Device Hub forward to watch
  --keep            leave the simulators booted and the demo backends running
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
        device: { type: 'string', multiple: true, default: ['iphone', 'ipad'] },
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
  for (const flow of flows) console.log(`${flow.name.padEnd(20)} ${(flow.devices ?? Object.keys(DEVICES)).join(', ').padEnd(18)} ${flow.title}`);
  process.exit(0);
}
const kinds = args.device.includes('all') ? Object.keys(DEVICES) : [...new Set(args.device)];
for (const kind of kinds) if (!DEVICES[kind]) fail(`Unknown device "${kind}".\n\n${USAGE}`);
if (!LOCALES.includes(args.locale)) fail(`Unknown locale "${args.locale}".\n\n${USAGE}`);
const picked = flows.filter((flow) => flow.setup || !args.only.length || args.only.some((name) => flow.name.includes(name)));
if (args.only.length && !picked.some((flow) => !flow.setup)) {
  // Only the setup flow left: fine when it was what was asked for.
  if (!picked.some((flow) => args.only.some((name) => flow.name.includes(name)))) fail(`No flow matches ${args.only.join(', ')}: see --list.`);
}

const workDir = resolve(process.env.TODEX_E2E_DIR ?? '/tmp/todex-e2e');
const startedAt = new Date();
const runDir = join(workDir, 'runs', startedAt.toISOString().replace(/[:.]/g, '-'));

const platform = {
  acquire: (kind) => Simulator.acquire(kind),
  missing: (kind) => `no installed iOS runtime has ${DEVICES[kind].types.join(' or ')}; add one in Xcode → Settings → Components.`,
  connect: ({ device, backend, locale }) => new AppContext({ sim: device, ui: new Ui(new AxeServer(device.udid), device.udid), backend, t: translator(locale), locale }),
  disconnect: ({ ui }) => ui.axe.stop(),
};

const app = resolve(args.app ?? builtApp(workDir));
try {
  for (const [tool, install] of [['axe', 'brew install cameroncooke/axe/axe'], ['xcrun', 'install Xcode 27 or later']]) {
    await run(tool, ['--version']).catch(() => fail(`${tool} is missing: ${install}.`));
  }
  await run('xcrun', ['devicectl', 'help', 'device', 'orientation']).catch(() => fail('This Xcode\'s devicectl cannot drive simulators: Xcode 27 or later is needed.'));
  if (args.build) await buildApp(workDir);
  if (!existsSync(join(app, 'main.jsbundle'))) {
    fail(existsSync(app) ? `${app} has no main.jsbundle: a Debug build needs Metro; use a Release build (--build).` : `No app at ${app}: run with --build first.`);
  }
  if (args.show) await run('open', ['-b', 'com.apple.dt.Devices']);
  const failed = await runSuite(platform, {
    flows: picked,
    kinds,
    app,
    locale: args.locale,
    language: systemLanguage(args.locale),
    workDir,
    runDir,
    startedAt,
    video: args.video,
    keep: args.keep,
  });
  process.exitCode = failed ? 1 : 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
