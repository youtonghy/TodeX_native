import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, open, readFile, readdir, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { poll, run, sleep } from './shell.mjs';

export const PACKAGE = 'com.youtonghy.todex';
const ACTIVITY = `${PACKAGE}/.MainActivity`;

/** The Android SDK, where Android Studio puts it unless the environment says otherwise. */
export const SDK = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT
  ?? join(homedir(), process.platform === 'darwin' ? 'Library/Android/sdk' : 'Android/Sdk');
export const ADB = join(SDK, 'platform-tools', 'adb');
export const EMULATOR = join(SDK, 'emulator', 'emulator');

/** A JDK the Android Gradle plugin takes: JAVA_HOME, else a JDK 17, else the one Android Studio brings. */
export function javaHome() {
  if (process.env.JAVA_HOME) return process.env.JAVA_HOME;
  if (process.platform !== 'darwin') return undefined;
  const found = spawnSync('/usr/libexec/java_home', ['-F', '-v', '17'], { encoding: 'utf8' });
  if (found.status === 0) return found.stdout.trim();
  return '/Applications/Android Studio.app/Contents/jbr/Contents/Home';
}

const AVD_HOME = process.env.ANDROID_AVD_HOME ?? join(process.env.ANDROID_USER_HOME ?? join(homedir(), '.android'), 'avd');
const ABI = process.arch === 'arm64' ? 'arm64-v8a' : 'x86_64';
/** System images the flows run on, the Pixels' own (Google Play) first; the Play image's 16 KB page variant and the headless test images are left out. */
const IMAGE_TAGS = ['google_apis_playstore', 'google_apis', 'default'];
/** Android 13, the first with a language setting per app. */
const MIN_API = 33;
const BOOT_TIMEOUT_MS = 420_000;

/**
 * The device kinds the flows run on, from Android Studio's device
 * definitions. Each gets a virtual device of its own, named here and listed
 * in the Device Manager: a run wipes it, so it must never be one somebody
 * else uses. `rotations` are `user_rotation` values: a tablet's natural
 * orientation is landscape.
 */
const UPRIGHT = { portrait: 0, landscapeLeft: 1, portraitUpsideDown: 2, landscapeRight: 3 };
export const DEVICES = {
  phone: {
    avd: 'TodeX_E2E_Pixel_10_Pro',
    name: 'Pixel 10 Pro',
    id: 'pixel_10_pro',
    rotations: UPRIGHT,
    hardware: { 'hw.lcd.width': 1280, 'hw.lcd.height': 2856, 'hw.lcd.density': 480 },
  },
  tablet: {
    avd: 'TodeX_E2E_Pixel_Tablet',
    name: 'Pixel Tablet',
    id: 'pixel_tablet',
    rotations: { landscapeLeft: 0, portrait: 1, landscapeRight: 2, portraitUpsideDown: 3 },
    hardware: { 'hw.lcd.width': 2560, 'hw.lcd.height': 1600, 'hw.lcd.density': 320, 'hw.initialOrientation': 'landscape' },
  },
  fold: {
    avd: 'TodeX_E2E_Pixel_10_Pro_Fold',
    name: 'Pixel 10 Pro Fold',
    id: 'pixel_10_pro_fold',
    rotations: UPRIGHT,
    hardware: {
      'hw.lcd.width': 2076,
      'hw.lcd.height': 2152,
      'hw.lcd.density': 390,
      'hw.displayRegion.0.1.xOffset': 0,
      'hw.displayRegion.0.1.yOffset': 0,
      'hw.displayRegion.0.1.width': 1080,
      'hw.displayRegion.0.1.height': 2364,
      'hw.sensor.hinge': 'yes',
      'hw.sensor.hinge.count': 1,
      'hw.sensor.hinge.type': 1,
      'hw.sensor.hinge.sub_type': 1,
      'hw.sensor.hinge.ranges': '0-180',
      'hw.sensor.hinge.defaults': 180,
      'hw.sensor.hinge.areas': '1038-0-0-2152',
      'hw.sensor.hinge.fold_to_displayRegion.0.1_at_posture': 1,
      'hw.sensor.posture_list': '1, 2, 3',
      'hw.sensor.hinge_angles_posture_definitions': '0-30, 30-150, 150-180',
    },
  },
};

const adb = (args, options) => run(ADB, args, options);

const versionOf = (platform) => platform.replace('android-', '').split('.').map(Number);

/** The newest installed system image that fits this computer and the flows, or null. */
async function pickImage() {
  const root = join(SDK, 'system-images');
  const platforms = (await readdir(root).catch(() => []))
    .filter((name) => /^android-\d+(\.\d+)?$/.test(name) && versionOf(name)[0] >= MIN_API)
    .sort((a, b) => versionOf(b)[0] - versionOf(a)[0] || (versionOf(b)[1] ?? 0) - (versionOf(a)[1] ?? 0));
  for (const platform of platforms) {
    for (const tag of IMAGE_TAGS) {
      if (existsSync(join(root, platform, tag, ABI, 'system.img'))) return { platform, tag, label: `Android API ${platform.replace('android-', '')}` };
    }
  }
  return null;
}

/** Writes the kind's virtual device as Android Studio's Device Manager would (no command line tools needed). */
async function writeAvd({ avd, id, hardware }, { platform, tag }) {
  const dir = join(AVD_HOME, `${avd}.avd`);
  const skin = join(SDK, 'skins', id);
  const config = {
    'AvdId': avd,
    'avd.ini.displayname': avd.replaceAll('_', ' '),
    'avd.ini.encoding': 'UTF-8',
    'PlayStore.enabled': tag === 'google_apis_playstore',
    'abi.type': ABI,
    'hw.cpu.arch': ABI === 'arm64-v8a' ? 'arm64' : 'x86_64',
    'hw.cpu.ncore': 4,
    'hw.ramSize': 4096,
    'vm.heapSize': 256,
    'disk.dataPartition.size': '8G',
    'hw.device.manufacturer': 'Google',
    'hw.device.name': id,
    'hw.initialOrientation': 'portrait',
    ...hardware,
    'hw.accelerometer': 'yes',
    'hw.gyroscope': 'yes',
    'hw.audioInput': 'no',
    'hw.camera.back': 'none',
    'hw.camera.front': 'none',
    'hw.gpu.enabled': 'yes',
    'hw.gpu.mode': 'auto',
    'hw.keyboard': 'yes',
    'hw.mainKeys': 'no',
    'hw.sdCard': 'no',
    'image.sysdir.1': `system-images/${platform}/${tag}/${ABI}/`,
    'tag.id': tag,
    'target': platform,
    ...(existsSync(skin) ? { 'skin.name': id, 'skin.path': skin, 'showDeviceFrame': 'yes' } : { 'showDeviceFrame': 'no' }),
  };
  await mkdir(dir, { recursive: true });
  const ini = (values) => `${Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n')}\n`;
  await writeFile(join(dir, 'config.ini'), ini(config));
  await writeFile(join(AVD_HOME, `${avd}.ini`), ini({ 'avd.ini.encoding': 'UTF-8', path: dir, 'path.rel': `avd/${avd}.avd`, target: platform }));
}

const portTaken = (port) => new Promise((done) => {
  const socket = createConnection({ host: '127.0.0.1', port });
  socket.on('connect', () => { socket.destroy(); done(true); });
  socket.on('error', () => done(false));
});

/** A console port (its adb port is the next one) no emulator has, away from the ones Android Studio starts at. */
async function freeConsolePort() {
  for (let port = 5600; port < 5680; port += 2) if (!(await portTaken(port)) && !(await portTaken(port + 1))) return port;
  throw new Error('No free emulator port between 5600 and 5680.');
}

/** One argument for the device's shell, which splits what `adb shell` gets a second time. */
export const quoted = (value) => `'${String(value).replaceAll("'", `'\\''`)}'`;

async function stopChild(child, signal = 'SIGINT') {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill(signal);
  await exited;
}

/**
 * One of the E2E virtual devices, as Android Studio's Device Manager lists
 * it: `emulator` wipes and boots it, `adb` does the rest. The counterpart of
 * the iOS `Simulator`, with the same methods.
 */
export class Emulator {
  constructor(kind, label) {
    this.kind = kind;
    this.device = DEVICES[kind];
    /** Device type and Android version, for the report. */
    this.label = label;
    this.serial = null;
    this.child = null;
    /** What the next boot is started with. */
    this.window = false;
    this.log = null;
  }

  /** The kind's virtual device, (re)written to its definition; null when no system image for it is installed. */
  static async acquire(kind) {
    const image = await pickImage();
    if (!image) return null;
    const device = DEVICES[kind];
    // A lock left by a crashed emulator is harmless: the emulator checks whether its owner lives.
    await writeAvd(device, image);
    return new Emulator(kind, `${device.name}, ${image.label}`);
  }

  /** What tells it apart from other devices, in the run's output. */
  get name() {
    return this.device.avd;
  }

  get udid() {
    return this.serial;
  }

  adb(args, options) {
    return adb(['-s', this.serial, ...args], options);
  }

  shell(command, options) {
    return this.adb(['shell', command], options);
  }

  /** The serial of this device when an earlier `--keep` run left it running, or null. */
  async runningSerial() {
    const lines = (await adb(['devices'])).split('\n');
    for (const line of lines) {
      const [serial, state] = line.split('\t');
      if (!serial?.startsWith('emulator-') || state?.trim() !== 'device') continue;
      const name = await adb(['-s', serial, 'emu', 'avd', 'name']).catch(() => '');
      if (name.split('\n')[0].trim() === this.device.avd) return serial;
    }
    return null;
  }

  async shutdown() {
    const serial = this.serial ?? await this.runningSerial();
    if (!serial) return;
    const { child } = this;
    await adb(['-s', serial, 'emu', 'kill']).catch(() => undefined);
    if (child && child.exitCode === null) {
      const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
      await once(child, 'exit');
      clearTimeout(timer);
    } else {
      await poll(async () => !(await adb(['devices'])).includes(`${serial}\t`), { timeout: 30_000, describe: `${serial} to stop` });
    }
    this.serial = null;
    this.child = null;
  }

  /** Back to a factory-new device, booted: no app, no keystore, no accounts. The app gets `language` (a BCP 47 tag) once installed. */
  async reset(language) {
    this.language = language;
    await this.shutdown();
    const port = await freeConsolePort();
    const log = await open(this.log, 'w');
    const child = spawn(EMULATOR, [
      `@${this.device.avd}`, '-port', String(port),
      '-wipe-data', '-no-snapshot', '-no-boot-anim', '-no-audio', '-no-metrics',
      ...(this.window ? [] : ['-no-window']),
      // Without a window the emulator draws in software, which a tablet's screen is too slow in.
      ...(process.platform === 'darwin' ? ['-gpu', 'host'] : []),
    ], { detached: true, stdio: ['ignore', log.fd, log.fd] });
    child.unref();
    await log.close();
    this.child = child;
    this.serial = `emulator-${port}`;
    await poll(async () => {
      if (child.exitCode !== null) throw new Error(`The emulator exited (${child.exitCode}): ${(await readFile(this.log, 'utf8')).trim().split('\n').slice(-5).join('\n')}`);
      return (await this.shell('getprop sys.boot_completed').catch(() => '')).trim() === '1';
    }, { timeout: BOOT_TIMEOUT_MS, interval: 2000, describe: `${this.device.avd} to boot (log: ${this.log})` });
    await this.prepare();
  }

  /** What would get in a flow's way on a new device: the lock screen, sleep, first-use tips and the system's own error dialogs. */
  async prepare() {
    await this.shell([
      'wm dismiss-keyguard',
      'svc power stayon true',
      // A crash of the app shows in its process id; a busy system's "isn't responding" would cover the app.
      'settings put global hide_error_dialogs 1',
      'settings put secure immersive_mode_confirmations confirmed',
      'settings put secure stylus_handwriting_enabled 0',
      'settings put system accelerometer_rotation 0',
      // The button offering to rotate floats over the app.
      'settings put secure show_rotation_suggestions 0',
      // Heads-up notifications cover the header for seconds.
      'settings put global heads_up_notifications_enabled 0',
    ].join('; '));
  }

  /** Installs the app with its permissions granted, so no system dialog asks for them. */
  async install(apk) {
    await this.adb(['install', '-r', '-g', apk], { timeout: 300_000 });
    this.uid = /uid:(\d+)/.exec(await this.shell(`pm list packages -U ${PACKAGE}`))?.[1];
    if (!this.uid) throw new Error(`${PACKAGE} is not installed from ${apk}`);
    // The app's own language setting in Android 13 and later; the system's cannot be set without root.
    await this.shell(`cmd locale set-app-locales ${PACKAGE} --locales ${this.language}`);
  }

  /** Makes a port of this computer's loopback reachable at the same address on the device. */
  forward(port) {
    return this.adb(['reverse', `tcp:${port}`, `tcp:${port}`]);
  }

  async launch() {
    await this.terminate();
    await this.start(`-n ${ACTIVITY}`);
  }

  terminate() {
    return this.shell(`am force-stop ${PACKAGE}`);
  }

  openUrl(url) {
    return this.start(`-a android.intent.action.VIEW -d ${quoted(url)} -n ${ACTIVITY}`);
  }

  async start(intent) {
    const output = await this.shell(`am start -W ${intent}`);
    if (/^Error/m.test(output)) throw new Error(`am start ${intent}: ${output.trim()}`);
  }

  /** The app's process id, or null when it is not running. */
  async appPid() {
    // pidof fails when there is none.
    const pid = Number((await this.shell(`pidof -s ${PACKAGE} || true`)).trim());
    return pid > 0 ? pid : null;
  }

  /** `portrait`, `landscapeLeft`, `landscapeRight` or `portraitUpsideDown`. */
  setOrientation(orientation) {
    // Not the `user_rotation` setting: right after a boot a change of it can go unnoticed.
    return this.shell(`cmd window user-rotation lock ${this.device.rotations[orientation]}`);
  }

  /** The system's appearance: `light` or `dark`. */
  setAppearance(mode) {
    return this.shell(`cmd uimode night ${mode === 'dark' ? 'yes' : 'no'}`);
  }

  /** The hinge of a foldable: `closed` (the cover screen) or `open`. */
  async setHinge(posture) {
    await this.adb(['emu', posture === 'closed' ? 'fold' : 'unfold']);
    const state = posture === 'closed' ? 'CLOSED' : 'OPENED';
    await poll(async () => (await this.shell('cmd device_state state')).includes(`'${state}'`), { describe: `the hinge to be ${posture}` });
    // Closing one locks it, as on the phone; the flows go on in the app, as after an unlock.
    await poll(async () => {
      await this.shell('input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard');
      await sleep(1000);
      return (await this.shell('dumpsys window')).includes('isKeyguardShowing=false');
    }, { timeout: 20_000, describe: 'the lock screen to go away' });
  }

  /** The id `screencap` and `screenrecord` know the lit display by (a foldable has two), or null for the only one. */
  async activeDisplay() {
    const displays = await this.shell('dumpsys SurfaceFlinger --displays');
    const lit = displays.split(/^(?=Display \d)/m).filter((block) => /^Display \d/.test(block) && /powerMode=On\b/.test(block));
    return lit.length === 1 ? /^Display (\d+)/.exec(lit[0])[1] : null;
  }

  /** Writes the app's log (JS console and crashes included) to `path` until the returned function is called. */
  recordLog(path) {
    const out = createWriteStream(path);
    const child = spawn(ADB, ['-s', this.serial, 'logcat', '-b', 'main,crash', '-v', 'time', '-T', '1', `--uid=${this.uid}`], { stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.pipe(out);
    return () => stopChild(child);
  }

  /** Records the screen (or the `display` of two) to `path` (MP4) until the returned function is called. */
  async recordVideo(path, display) {
    const file = '/sdcard/todex-e2e.mp4';
    const child = spawn(ADB, ['-s', this.serial, 'shell', `screenrecord --time-limit 0 --bit-rate 4M ${display ? `--display-id ${display} ` : ''}${file}`], { stdio: 'ignore' });
    await sleep(500);
    if (child.exitCode !== null) throw new Error('screenrecord could not record the screen');
    return async () => {
      const exited = child.exitCode === null ? once(child, 'exit') : null;
      // On the device, so it finishes the movie; killing adb would cut it off.
      await this.shell('pkill -INT screenrecord || true');
      await exited;
      await this.adb(['pull', file, path], { timeout: 120_000 });
      await this.shell(`rm -f ${file}`);
    };
  }
}
