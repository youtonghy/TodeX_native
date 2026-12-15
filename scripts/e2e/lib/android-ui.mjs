import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { ADB, quoted } from './emulator.mjs';
import { poll, sleep } from './shell.mjs';
import { FIELD, KEY, MODIFIER, Ui, describe, letterKey, normalize } from './ui.mjs';
import { UsbKeyboard } from './usb-keyboard.mjs';

const KEYCODE = { return: 'KEYCODE_ENTER', escape: 'KEYCODE_ESCAPE', backspace: 'KEYCODE_DEL' };

/** Android's view classes by the type names the flows use; any other keeps its class name. */
const TYPES = { EditText: 'TextField', TextView: 'StaticText', ImageButton: 'Button' };

/** The reader's nodes in the shape the iOS tree has, frames in dp (`scale` pixels each); what the keyboard covers does not show. */
function shaped({ nodes, keyboard }, scale) {
  const covered = ([left, top, right, bottom]) => {
    if (!keyboard) return false;
    const [x, y] = [(left + right) / 2, (top + bottom) / 2];
    return x > keyboard[0] && x < keyboard[2] && y > keyboard[1] && y < keyboard[3];
  };
  const counts = new Map();
  for (const { parent } of nodes) counts.set(parent, (counts.get(parent) ?? 0) + 1);
  return nodes.map((node, index) => {
    const [left, top, right, bottom] = node.bounds.map((pixels) => pixels / scale);
    const kind = node.class.split('.').pop();
    const input = kind === 'EditText';
    const state = node.expanded ? 'expanded' : node.checked || node.selected ? '1' : '';
    return {
      label: node.description || (input ? node.hint : node.text),
      value: !input ? state : node.showsHint ? '' : node.text,
      id: node.id,
      type: node.heading ? 'Heading' : TYPES[kind] ?? kind,
      enabled: node.enabled,
      focused: node.focused,
      visible: node.visible && !covered(node.bounds),
      traits: [],
      frame: { x: left, y: top, width: right - left, height: bottom - top },
      children: counts.get(index) ?? 0,
    };
  });
}

/** The screen of an Android device: the accessibility tree TalkBack gets, and `input`. Frames and taps are in dp, as on iOS in points. */
export class AndroidUi extends Ui {
  constructor(emulator, reader) {
    super(null, emulator.serial);
    this.reader = reader;
    this.usbKeyboard = new UsbKeyboard(emulator.serial);
    this.emulator = emulator;
    this.scale = 1;
  }

  shell(command, options) {
    return this.emulator.shell(command, options);
  }

  async measure() {
    const [density, displays, id] = [await this.shell('wm density'), await this.shell('dumpsys window displays'), await this.emulator.activeDisplay()];
    this.scale = Number(/Override density: (\d+)/.exec(density)?.[1] ?? /Physical density: (\d+)/.exec(density)?.[1]) / 160;
    const [, width, height] = /\bcur=(\d+)x(\d+)/.exec(displays);
    this.screen = { id, width: Number(width) / this.scale, height: Number(height) / this.scale };
    return this.screen;
  }

  async tree() {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const screen = await this.reader.read();
        // None while one window closes and the next opens.
        if (screen.nodes.length || attempt === 4) return shaped(screen, this.scale);
      } catch (error) {
        // A read is safe to repeat; the reader starts again by itself.
        if (attempt === 4) throw error;
      }
      await sleep(500);
    }
  }

  px(value) {
    return Math.round(value * this.scale);
  }

  tapAt(x, y) {
    return this.shell(`input tap ${this.px(x)} ${this.px(y)}`);
  }

  async longPress(locator, { seconds = 0.8, ...options } = {}) {
    const { frame } = await this.steady(locator, options);
    const at = `${this.px(frame.x + frame.width / 2)} ${this.px(frame.y + frame.height / 2)}`;
    await this.shell(`input swipe ${at} ${at} ${Math.round(seconds * 1000)}`);
  }

  async keyboardShown() {
    const { keyboard } = await this.reader.read();
    // With a hardware keyboard, Gboard shrinks to a small toolbar.
    return keyboard !== undefined && (keyboard[2] - keyboard[0]) / this.scale > this.screen.width / 2;
  }

  async hideKeyboard() {
    // Back closes the keyboard first, and the screen only when there is none.
    if (!(await this.keyboardShown())) return;
    await this.shell('input keyevent KEYCODE_BACK');
    await poll(async () => !(await this.keyboardShown()), { describe: 'the keyboard to go away' });
  }

  /** Focuses a field by a tap and replaces its text; the field has to keep the focus, as for a user's typing. */
  async fill(locator, text) {
    const { label, where } = normalize(locator);
    await this.tap(locator);
    await poll(() => this.reader.setText(text), { describe: `${describe(locator)} to take the focus` });
    await this.see({ label, where, type: FIELD, value: text });
  }

  /**
   * Types into what has the focus, for what is no field (the terminal). The
   * input method is off meanwhile, so the keys arrive as they are: Gboard
   * composes them into words, in Pinyin when the app's language is Chinese.
   * `input text` takes %s for a space, and US keys only.
   */
  async type(text) {
    const method = (await this.shell('settings get secure default_input_method')).trim();
    await this.shell(`ime disable ${method}`);
    try {
      await poll(async () => !(await this.keyboardShown()), { describe: 'the keyboard to go away' });
      await this.shell(`input text ${quoted(text.replaceAll(' ', '%s'))}`);
    } finally {
      await this.shell(`ime enable ${method}; ime set ${method}`);
    }
  }

  /** A hardware keyboard's shortcut, named as on iOS: `command` is Ctrl, as the app takes it off Apple keyboards. */
  async shortcut(modifiers, letter) {
    await this.usbKeyboard.plug();
    await this.usbKeyboard.press(letterKey(letter), modifiers.split('+').map((name) => MODIFIER[name === 'command' ? 'control' : name]));
  }

  press(key) {
    return this.usbKeyboard.plugged ? this.usbKeyboard.press(KEY[key]) : this.shell(`input keyevent ${KEYCODE[key]}`);
  }

  swipe(from, to, seconds = 0.4) {
    return this.shell(`input swipe ${[from.x, from.y, to.x, to.y].map((value) => this.px(value)).join(' ')} ${Math.round(seconds * 1000)}`);
  }

  async brightness() {
    // Width, height, format and colour space, then RGBA.
    const image = await this.screencap([]);
    const pixels = image.readUInt32LE(0) * image.readUInt32LE(4);
    const start = image.length - pixels * 4;
    let sum = 0;
    let count = 0;
    for (let pixel = 0; pixel < pixels; pixel += 251) {
      const at = start + pixel * 4;
      sum += image[at] + image[at + 1] + image[at + 2];
      count += 3;
    }
    return sum / count / 255;
  }

  async screenshot(path) {
    await writeFile(path, await this.screencap(['-p']));
  }

  screencap(options) {
    const args = this.screen.id ? ['-d', this.screen.id, ...options] : options;
    return new Promise((done, reject) => {
      execFile(ADB, ['-s', this.emulator.serial, 'exec-out', 'screencap', ...args], { encoding: 'buffer', maxBuffer: 128 * 1024 * 1024, timeout: 30_000 }, (error, stdout) => {
        if (error) reject(error);
        else done(stdout);
      });
    });
  }
}
