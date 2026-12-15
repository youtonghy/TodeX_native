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
import { copyFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { flows } from './flows/index.mjs';
import { AppContext } from './lib/app.mjs';
import { AxeServer } from './lib/axe.mjs';
import { DemoBackend } from './lib/backend.mjs';
import { buildApp, builtApp } from './lib/build.mjs';
import { writeReport } from './lib/report.mjs';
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

/** Runs one flow and returns its result; a failure leaves a screenshot, the accessibility tree and the backend's log. */
async function runFlow(flow, app, dir) {
  const started = Date.now();
  const artifacts = [];
  const steps = [];
  await mkdir(dir, { recursive: true });
  app.dir = dir;
  app.shots = 0;
  app.onStep = (name) => steps.push(name);
  const stopLog = app.sim.recordLog(join(dir, 'app.log'));
  let stopVideo = null;
  try {
    await app.sim.setAppearance('light');
    await app.restPosture();
    if (args.video) stopVideo = await app.sim.recordVideo(join(dir, 'screen.mp4'), app.ui.screen.id);
    await app.relaunch();
    await flow.run(app);
    await app.assertAlive();
    return { flow: flow.name, status: 'passed', ms: Date.now() - started, artifacts };
  } catch (error) {
    const keep = async (name, write) => {
      try {
        await write(join(dir, name));
        artifacts.push(join(dir, name));
      } catch (cause) {
        console.error(`  could not save ${name}: ${cause.message}`);
      }
    };
    await keep('failure.png', (path) => app.ui.screenshot(path));
    await keep('failure-tree.jsonl', (path) => app.ui.saveTree(path));
    await keep('backend.log', (path) => copyFile(app.backend.log, path));
    artifacts.push(join(dir, 'app.log'));
    if (stopVideo) artifacts.push(join(dir, 'screen.mp4'));
    // A crash explains a timeout better than the timeout does.
    const crash = await app.assertAlive().then(() => null, (cause) => cause);
    const message = [crash?.message, error.message].filter(Boolean).join('\n');
    return { flow: flow.name, status: 'failed', ms: Date.now() - started, step: steps.at(-1), message, artifacts };
  } finally {
    await stopVideo?.();
    await stopLog();
  }
}

/** Every picked flow on one device kind, in order; null when this Mac has no runtime for the kind. */
async function runDevice(kind, app) {
  const sim = await Simulator.acquire(kind);
  if (!sim) {
    console.log(`\n${kind}: no installed iOS runtime has ${DEVICES[kind].types.join(' or ')}; add one in Xcode → Settings → Components.`);
    return null;
  }
  console.log(`\n${kind}: ${sim.label} (${sim.udid})`);
  const axe = new AxeServer(sim.udid);
  const results = [];
  let backend = null;
  try {
    await sim.reset(systemLanguage(args.locale));
    await sim.install(app);
    backend = await DemoBackend.start(join(workDir, `backend-${kind}`));
    const context = new AppContext({ sim, ui: new Ui(axe, sim.udid), backend, t: translator(args.locale), locale: args.locale });
    let blocked = '';
    for (const flow of picked.filter((item) => !item.devices || item.devices.includes(kind))) {
      const result = blocked
        ? { flow: flow.name, status: 'skipped', ms: 0, message: blocked, artifacts: [] }
        : await runFlow(flow, context, join(runDir, kind, flow.name));
      results.push(result);
      if (flow.setup && result.status === 'failed') blocked = `The setup flow "${flow.name}" failed`;
      const mark = { passed: '✓', failed: '✗', skipped: '-' }[result.status];
      console.log(`  ${mark} ${flow.name} (${(result.ms / 1000).toFixed(1)} s)`);
      if (result.status === 'failed') console.log(`${result.step ? `    at: ${result.step}\n` : ''}${result.message.replace(/^/gm, '    ')}\n    ${join(runDir, kind, flow.name)}`);
    }
  } finally {
    await axe.stop();
    if (!args.keep) {
      await backend?.stop();
      await sim.shutdown();
    } else if (backend) {
      console.log(`  kept: ${sim.udid}, backend ${backend.url} (${backend.dir})`);
    }
  }
  return { kind, label: sim.label, results };
}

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
  await mkdir(runDir, { recursive: true });
  if (args.show) await run('open', ['-b', 'com.apple.dt.Devices']);
  const devices = [];
  for (const kind of kinds) {
    const device = await runDevice(kind, app);
    // A device asked for that could not run is not a pass.
    devices.push(device ?? { kind, label: 'no runtime', results: [{ flow: 'device', status: 'failed', ms: 0, message: `No installed iOS runtime has ${DEVICES[kind].types.join(' or ')}`, artifacts: [] }] });
    await writeReport(runDir, { startedAt, locale: args.locale, app, devices });
  }
  const results = devices.flatMap((device) => device.results);
  const count = (status) => results.filter((result) => result.status === status).length;
  console.log(`\n${count('passed')} passed, ${count('failed')} failed, ${count('skipped')} skipped. Report: ${runDir}`);
  process.exitCode = count('failed') ? 1 : 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 2;
}
