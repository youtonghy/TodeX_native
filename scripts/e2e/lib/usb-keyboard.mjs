import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { ADB } from './emulator.mjs';
import { poll, run, sleep } from './shell.mjs';

const NAME = 'TodeX E2E keyboard';
/** The report descriptor of a USB boot keyboard: a byte of modifiers, a reserved one and six key usages. */
const DESCRIPTOR = [
  0x05, 0x01, 0x09, 0x06, 0xa1, 0x01, 0x05, 0x07, 0x19, 0xe0, 0x29, 0xe7, 0x15, 0x00, 0x25, 0x01, 0x75, 0x01, 0x95, 0x08, 0x81, 0x02,
  0x95, 0x01, 0x75, 0x08, 0x81, 0x01, 0x19, 0x00, 0x29, 0x65, 0x15, 0x00, 0x25, 0x65, 0x75, 0x08, 0x95, 0x06, 0x81, 0x00, 0xc0,
];
const KEY_MS = 60;
const FIRST_MODIFIER = 224;

/**
 * A USB keyboard plugged into the device (Android's own `hid` command). The
 * app takes its shortcuts from hardware keyboards only, and what `adb shell
 * input` sends comes from a virtual one.
 */
export class UsbKeyboard {
  constructor(serial) {
    this.serial = serial;
    this.child = null;
  }

  get plugged() {
    return this.child !== null;
  }

  write(command) {
    this.child.stdin.write(`${JSON.stringify({ id: 1, ...command })}\n`);
  }

  async plug() {
    if (this.plugged) return;
    const child = spawn(ADB, ['-s', this.serial, 'shell', '-T', 'hid -'], { stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('close', () => { if (this.child === child) this.child = null; });
    // A write after the device went away: `plugged` tells.
    child.stdin.on('error', () => undefined);
    this.child = child;
    this.write({ command: 'register', name: NAME, vid: 0x18d1, pid: 1, bus: 'usb', source: 'KEYBOARD', descriptor: DESCRIPTOR });
    await poll(async () => {
      if (!this.plugged) throw new Error('The device has no working `hid` command: the keyboard could not be plugged in.');
      return (await run(ADB, ['-s', this.serial, 'shell', 'dumpsys input'])).includes(NAME);
    }, { describe: 'the USB keyboard to be recognized' });
    // The new keyboard changes the app's configuration (and puts the on-screen one away).
    await sleep(1000);
  }

  /** Presses `key` with `modifiers` held, all HID usages. */
  async press(key, modifiers = []) {
    const held = modifiers.reduce((bits, usage) => bits | (1 << (usage - FIRST_MODIFIER)), 0);
    this.write({ command: 'report', report: [held, 0, key, 0, 0, 0, 0, 0] });
    await sleep(KEY_MS);
    this.write({ command: 'report', report: [0, 0, 0, 0, 0, 0, 0, 0] });
    await sleep(KEY_MS);
  }

  async unplug() {
    const { child } = this;
    if (!child) return;
    const closed = once(child, 'close');
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 3000);
    await closed;
    clearTimeout(timer);
  }
}
