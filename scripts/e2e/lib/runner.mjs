import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DemoBackend } from './backend.mjs';
import { writeReport } from './report.mjs';

const MARKS = { passed: '✓', failed: '✗', skipped: '-' };

/** Runs one flow and returns its result; a failure leaves a screenshot, the accessibility tree and the backend's log. */
async function runFlow(flow, app, dir, video) {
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
    // On the screen it starts on: a foldable has two.
    if (video) stopVideo = await app.sim.recordVideo(join(dir, 'screen.mp4'), app.ui.screen.id);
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

/** Every picked flow on one device kind, in order; null when this computer cannot run the kind. */
async function runDevice(kind, platform, options) {
  const { flows, app, locale, language, workDir, runDir, video, keep } = options;
  const device = await platform.acquire(kind);
  if (!device) return null;
  console.log(`\n${kind}: ${device.label} (${device.name})`);
  const results = [];
  let backend = null;
  let context = null;
  const release = async () => {
    await Promise.allSettled([backend?.stop(), device.shutdown()]);
  };
  // The emulator and the backend are processes of their own: an interrupted run must not leave them behind.
  const interrupted = () => {
    console.log(`\nInterrupted: stopping ${kind}…`);
    void release().finally(() => process.exit(130));
  };
  process.once('SIGINT', interrupted);
  process.once('SIGTERM', interrupted);
  try {
    await device.reset(language);
    await device.install(app);
    backend = await DemoBackend.start(join(workDir, `backend-${kind}`));
    context = await platform.connect({ device, backend, locale });
    let blocked = '';
    for (const flow of flows.filter((item) => !item.devices || item.devices.includes(kind))) {
      const result = blocked
        ? { flow: flow.name, status: 'skipped', ms: 0, message: blocked, artifacts: [] }
        : await runFlow(flow, context, join(runDir, kind, flow.name), video);
      results.push(result);
      if (flow.setup && result.status === 'failed') blocked = `The setup flow "${flow.name}" failed`;
      console.log(`  ${MARKS[result.status]} ${flow.name} (${(result.ms / 1000).toFixed(1)} s)`);
      if (result.status === 'failed') console.log(`${result.step ? `    at: ${result.step}\n` : ''}${result.message.replace(/^/gm, '    ')}\n    ${join(runDir, kind, flow.name)}`);
    }
  } finally {
    process.off('SIGINT', interrupted);
    process.off('SIGTERM', interrupted);
    if (context) await platform.disconnect?.(context);
    if (!keep) {
      await release();
    } else if (backend) {
      console.log(`  kept: ${device.udid}, backend ${backend.url} (${backend.dir})`);
    }
  }
  return { kind, label: device.label, results };
}

/**
 * Runs the flows on each device kind in turn and writes the report; returns
 * how many failed. A platform is `{ acquire(kind), missing(kind),
 * connect({ device, backend, locale }), disconnect?(context) }`: `acquire`
 * gives its device (null when the kind cannot run here, which `missing` then
 * explains) and `connect` the `AppContext` the flows use.
 */
export async function runSuite(platform, options) {
  const { kinds, locale, app, runDir, startedAt } = options;
  await mkdir(runDir, { recursive: true });
  const devices = [];
  for (const kind of kinds) {
    let device = await runDevice(kind, platform, options);
    if (!device) {
      // A device asked for that could not run is not a pass.
      console.log(`\n${kind}: ${platform.missing(kind)}`);
      device = { kind, label: 'not available', results: [{ flow: 'device', status: 'failed', ms: 0, message: platform.missing(kind), artifacts: [] }] };
    }
    devices.push(device);
    await writeReport(runDir, { startedAt, locale, app, devices });
  }
  const results = devices.flatMap((device) => device.results);
  const count = (status) => results.filter((result) => result.status === status).length;
  console.log(`\n${count('passed')} passed, ${count('failed')} failed, ${count('skipped')} skipped. Report: ${runDir}`);
  return count('failed');
}
