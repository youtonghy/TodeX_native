import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { ADB, SDK, javaHome } from './emulator.mjs';
import { run } from './shell.mjs';

const SOURCE = join(dirname(fileURLToPath(import.meta.url)), '..', 'device', 'ScreenReader.java');
const ON_DEVICE = '/data/local/tmp/todex-e2e-reader.jar';
const REPLY_TIMEOUT_MS = 20_000;
/** The oldest Android the reader's bytecode runs on (API 30). */
const MIN_API = '30';

const byVersion = (a, b) => a.localeCompare(b, 'en', { numeric: true });

/** The newest stable item of an SDK folder (`platforms`, `build-tools`) that holds `file`. */
async function newest(folder, file) {
  const names = (await readdir(join(SDK, folder)).catch(() => [])).filter((name) => /^(android-)?[\d.]+$/.test(name) && existsSync(join(SDK, folder, name, file)));
  const name = names.sort(byVersion).at(-1);
  if (!name) throw new Error(`No ${file} in ${join(SDK, folder)}: install it in Android Studio's SDK Manager.`);
  return join(SDK, folder, name, file);
}

/** Compiles `device/ScreenReader.java` into a jar for the device with the JDK and the SDK's `d8`, unless that was done since it last changed. */
export async function buildReader(workDir) {
  const jar = join(workDir, 'screen-reader.jar');
  const built = await stat(jar).catch(() => null);
  if (built && built.mtimeMs > (await stat(SOURCE)).mtimeMs) return jar;
  const classes = join(workDir, 'screen-reader');
  await rm(classes, { recursive: true, force: true });
  await mkdir(classes, { recursive: true });
  const java = javaHome();
  const env = { ...process.env, ...(java ? { JAVA_HOME: java } : {}) };
  const platform = await newest('platforms', 'android.jar');
  await run(java ? join(java, 'bin', 'javac') : 'javac', ['-Xlint:-options', '-source', '11', '-target', '11', '-classpath', platform, '-d', classes, SOURCE], { env });
  const files = (await readdir(classes)).filter((name) => name.endsWith('.class')).map((name) => join(classes, name));
  await run(await newest('build-tools', 'd8'), ['--min-api', MIN_API, '--lib', platform, '--output', jar, ...files], { env });
  return jar;
}

/** The reader running on one device, the counterpart of the iOS suite's `axe serve`: a command line in, a JSON line out. */
export class ScreenReader {
  constructor(serial, jar) {
    this.serial = serial;
    this.jar = jar;
    this.child = null;
    this.waiting = [];
    this.tail = Promise.resolve();
  }

  async start() {
    await run(ADB, ['-s', this.serial, 'push', this.jar, ON_DEVICE]);
    const child = spawn(ADB, ['-s', this.serial, 'shell', '-T', `CLASSPATH=${ON_DEVICE}:/system/framework/uiautomator.jar exec app_process /system/bin ScreenReader`], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    let errors = '';
    child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-2000); });
    const failAll = (error) => {
      if (this.child === child) this.child = null;
      for (const waiter of this.waiting.splice(0)) waiter.reject(error);
    };
    child.on('error', (error) => failAll(new Error(`The screen reader did not start: ${error.message}`)));
    child.on('close', (code) => failAll(new Error(`The screen reader exited (${code}) ${errors.trim()}`)));
    // A write to a reader that just exited: the close handler reports it.
    child.stdin.on('error', () => undefined);
    createInterface({ input: child.stdout }).on('line', (line) => this.waiting.shift()?.resolve(line));
    const ready = await this.reply();
    if (ready !== 'ready') throw new Error(`The screen reader is not ready: ${ready}`);
  }

  reply() {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        // Later replies would be taken for this one's: the process is of no more use.
        this.child?.kill();
        reject(new Error(`The screen reader did not answer within ${REPLY_TIMEOUT_MS / 1000} s`));
      }, REPLY_TIMEOUT_MS);
      const settle = (done) => (value) => { clearTimeout(timer); done(value); };
      this.waiting.push({ resolve: settle(resolve), reject: settle(reject) });
    });
  }

  /** The active window's nodes and the keyboard's bounds (absent while it is away). */
  read() {
    return this.send('read');
  }

  /** Replaces the focused field's text; false when no field has the focus. */
  async setText(text) {
    return (await this.send(`set ${JSON.stringify(text)}`)).done;
  }

  send(command) {
    const next = this.tail.then(async () => {
      if (!this.child) await this.start();
      const reply = this.reply();
      this.child.stdin.write(`${command}\n`);
      return JSON.parse(await reply);
    });
    this.tail = next.catch(() => undefined);
    return next;
  }

  async stop() {
    const { child } = this;
    if (!child) return;
    const exited = once(child, 'close');
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 3000);
    await exited;
    clearTimeout(timer);
  }
}
