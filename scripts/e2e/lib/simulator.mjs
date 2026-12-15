import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { poll, run } from './shell.mjs';

export const BUNDLE_ID = 'com.youtonghy.todex';

/**
 * The device kinds the flows run on. Each gets a simulator of its own, named
 * here: a run erases it, so it must never be one somebody else uses.
 */
export const DEVICES = {
  iphone: { name: 'TodeX E2E iPhone', types: ['iPhone 18 Pro', 'iPhone 17 Pro', 'iPhone 17'] },
  ipad: { name: 'TodeX E2E iPad', types: ['iPad Pro 11-inch (M5)', 'iPad Pro 11-inch (M4)', 'iPad Air 11-inch (M4)'] },
  duo: { name: 'TodeX E2E iPhone Duo', types: ['iPhone Duo'] },
};

const simctl = (args, options) => run('xcrun', ['simctl', ...args], options);
const simctlJson = async (...args) => JSON.parse(await simctl([...args, '-j']));

const versionParts = (version) => version.split('.').map(Number);
function newestFirst(a, b) {
  const [left, right] = [versionParts(a.version), versionParts(b.version)];
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const difference = (right[i] ?? 0) - (left[i] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

/** The newest installed iOS runtime that can run one of the kind's device types, or null. */
async function pickRuntime(types) {
  const { runtimes } = await simctlJson('list', 'runtimes', 'available');
  const ios = runtimes.filter((runtime) => runtime.platform === 'iOS').sort(newestFirst);
  for (const runtime of ios) {
    for (const name of types) {
      const type = runtime.supportedDeviceTypes?.find((item) => item.name === name);
      if (type) return { runtime: runtime.identifier, type: type.identifier, label: `${name}, iOS ${runtime.version}` };
    }
  }
  return null;
}

/**
 * One of the E2E simulators, as Device Hub lists it: `simctl` creates, erases
 * and boots it, `devicectl` (the tool Device Hub shares its services with)
 * sets its orientation, appearance and status bar.
 */
export class Simulator {
  constructor(kind, udid, label) {
    this.kind = kind;
    this.udid = udid;
    /** Device type and iOS version, for the report. */
    this.label = label;
  }

  /** The kind's simulator, created when missing (or when its runtime is gone); null when no installed runtime has the device type. */
  static async acquire(kind) {
    const { name, types } = DEVICES[kind];
    const picked = await pickRuntime(types);
    if (!picked) return null;
    const { devices } = await simctlJson('list', 'devices');
    const named = Object.entries(devices).flatMap(([runtime, list]) => list.filter((device) => device.name === name).map((device) => ({ ...device, runtime })));
    const usable = named.find((device) => device.isAvailable && device.runtime === picked.runtime && device.deviceTypeIdentifier === picked.type);
    // Same name, older runtime or type: ours too (the name says so), and of no use any more.
    for (const device of named) if (device !== usable) await simctl(['delete', device.udid]);
    const udid = usable?.udid ?? (await simctl(['create', name, picked.type, picked.runtime])).trim();
    return new Simulator(kind, udid, picked.label);
  }

  /** What tells it apart from other devices, in the run's output. */
  get name() {
    return this.udid;
  }

  devicectl(...args) {
    return run('xcrun', ['devicectl', '--quiet', 'device', ...args, '--device', this.udid]);
  }

  async state() {
    const { devices } = await simctlJson('list', 'devices');
    return Object.values(devices).flat().find((device) => device.udid === this.udid)?.state;
  }

  async shutdown() {
    if (await this.state() !== 'Shutdown') await simctl(['shutdown', this.udid]);
  }

  /** Back to a factory-new device, booted, in `language`: no app, no keychain (an uninstall alone keeps the keychain). */
  async reset(language) {
    await this.shutdown();
    await simctl(['erase', this.udid]);
    await this.writeRegion(language);
    await simctl(['bootstatus', this.udid, '-b'], { timeout: 300_000 });
    // One clock and battery in every screenshot.
    await this.devicectl('simulate', 'statusBar', 'preset', 'screenshot').catch(() => undefined);
  }

  /**
   * The system's language and keyboard, written before the first boot: a new
   * simulator otherwise takes the Mac's, and an input method such as Pinyin
   * would compose what the flows type. Nothing corrects or completes the text
   * either: an inline prediction shows as the field's value, as if typed.
   */
  async writeRegion(language) {
    const dir = join(homedir(), 'Library/Developer/CoreSimulator/Devices', this.udid, 'data/Library/Preferences');
    await mkdir(dir, { recursive: true });
    const keyboard = 'en_US@sw=QWERTY;hw=Automatic';
    const write = async (domain, values) => {
      const path = join(dir, `${domain}.plist`);
      await writeFile(path, JSON.stringify(values));
      await run('plutil', ['-convert', 'binary1', path]);
    };
    await write('.GlobalPreferences', {
      AppleLanguages: [language],
      AppleLocale: language.replaceAll('-', '_'),
      AppleKeyboards: [keyboard],
      AppleKeyboardsExpanded: 1,
    });
    await write('com.apple.keyboard.preferences', {
      // Else a Chinese system starts on Pinyin though it is not among the keyboards.
      KeyboardsCurrentAndNext: [keyboard, keyboard],
      KeyboardLastUsed: keyboard,
      KeyboardAutocorrection: false,
      KeyboardPrediction: false,
      KeyboardShowPredictionBar: false,
      KeyboardInlineCompletion: false,
    });
  }

  install(app) {
    return simctl(['install', this.udid, app], { timeout: 180_000 });
  }

  launch() {
    return simctl(['launch', '--terminate-running-process', this.udid, BUNDLE_ID]);
  }

  terminate() {
    // Fails when the app is not running, which is the state asked for.
    return simctl(['terminate', this.udid, BUNDLE_ID]).catch(() => undefined);
  }

  /** Opens the app at one of its links. `simctl openurl` would stop at the system's "Open in TodeX?" question. */
  openUrl(url) {
    return this.devicectl('process', 'openURL', url);
  }

  /** The app's process id, or null when it is not running. */
  async appPid() {
    const list = await simctl(['spawn', this.udid, 'launchctl', 'list']);
    const line = list.split('\n').find((row) => row.includes(`UIKitApplication:${BUNDLE_ID}[`));
    const pid = Number(line?.split('\t')[0]);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  }

  /** `portrait`, `landscapeLeft`, `landscapeRight` or `portraitUpsideDown`. */
  setOrientation(orientation) {
    return this.devicectl('orientation', 'set', orientation);
  }

  /** The system's appearance: `light` or `dark`. */
  setAppearance(mode) {
    return this.devicectl('settings', 'appearance', '--mode', mode);
  }

  /** Writes the app's log (JS console included) to `path` until the returned function is called. */
  recordLog(path) {
    const out = createWriteStream(path);
    const child = spawn('xcrun', ['simctl', 'spawn', this.udid, 'log', 'stream', '--level', 'info', '--style', 'compact', '--predicate', 'process == "TodeX"'], { stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.pipe(out);
    return () => stopChild(child);
  }

  /** Records one screen (its id) to `path` (MP4) until the returned function is called. */
  async recordVideo(path, screen) {
    const child = spawn('xcrun', ['simctl', 'io', this.udid, 'recordVideo', `--display=${screen}`, '--codec', 'h264', '--force', path], { stdio: ['ignore', 'ignore', 'pipe'] });
    let started = false;
    child.stderr.on('data', (chunk) => { started ||= String(chunk).includes('Recording started'); });
    await poll(() => started || child.exitCode !== null, { timeout: 15_000, describe: 'the screen recording to start' });
    if (child.exitCode !== null) throw new Error('simctl could not record the screen');
    return () => stopChild(child);
  }
}

async function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  // simctl finishes the movie on SIGINT.
  child.kill('SIGINT');
  await exited;
}
