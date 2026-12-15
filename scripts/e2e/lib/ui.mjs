import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { poll, run, sleep } from './shell.mjs';

/** USB HID usages `axe` takes. */
export const KEY = { return: 40, escape: 41, backspace: 42 };
export const MODIFIER = { command: 227, shift: 225, option: 226, control: 224 };
export const letterKey = (letter) => letter.toLowerCase().charCodeAt(0) - 97 + 4;

/** What a text input is in the tree. */
export const FIELD = /^Text(Field|Area|View)$/;

const DEFAULT_TIMEOUT = 15_000;
/**
 * How long an element stands still before it is tapped. The tree has a pushed
 * screen at its final place from the start, while UIKit takes no touches
 * until the transition (about half a second) is over.
 */
const STILL_MS = 600;
const STILL_INTERVAL = 150;
/** The on-screen keyboard's slide. */
const KEYBOARD_MS = 500;
/**
 * Keys sent right behind a field's first one get lost ("attention" arrives as
 * "a", "http:" as "h:"), so the first goes alone and the rest in small groups.
 */
const FIRST_KEY_MS = 500;
const TYPED_AT_ONCE = 4;

/** Every accessibility element of `axe describe-ui`, depth first, with the fields the flows use. */
function flatten(nodes, out = []) {
  for (const node of nodes ?? []) {
    const { frame } = node;
    out.push({
      label: node.AXLabel ?? '',
      value: node.AXValue === null || node.AXValue === undefined ? '' : String(node.AXValue),
      id: node.AXUniqueId ?? '',
      type: node.type ?? '',
      enabled: node.enabled !== false,
      traits: node.traits ?? [],
      frame,
      children: node.children?.length ?? 0,
    });
    flatten(node.children, out);
  }
  return out;
}

const matches = (wanted, text) => (wanted instanceof RegExp ? wanted.test(text) : wanted === text);
/** iOS leaves the role off some buttons (menu items, ones drawn a moment ago): they show as childless plain elements. */
const matchesType = (wanted, node) => matches(wanted, node.type)
  || (wanted === 'Button' && /^(Group|GenericElement)$/.test(node.type) && node.children === 0);
const center = ({ frame }) => ({ x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 });
const sameFrame = (a, b) => ['x', 'y', 'width', 'height'].every((side) => Math.abs(a[side] - b[side]) < 1);
const contains = (outer, inner) => inner.x >= outer.x - 1 && inner.y >= outer.y - 1
  && inner.x + inner.width <= outer.x + outer.width + 1 && inner.y + inner.height <= outer.y + outer.height + 1;

/** Repeats a read that failed. Only for reads: a tap must never go out twice. */
async function retried(read) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await read();
    } catch (error) {
      if (attempt === 4) throw error;
      await sleep(1000);
    }
  }
}

/** A locator in words, for messages. */
export function describe(locator) {
  const { label, value, type, id } = normalize(locator);
  return [type ?? 'element', label !== undefined && `labelled ${label}`, value !== undefined && `with value ${value}`, id !== undefined && `with id ${id}`].filter(Boolean).join(' ');
}

export const normalize = (locator) => (typeof locator === 'string' || locator instanceof RegExp ? { label: locator } : locator);

/** Mean brightness of an uncompressed 24 or 32 bit BMP, from a grid of its pixels. */
function bitmapBrightness(file) {
  const start = file.readUInt32LE(10);
  const width = file.readInt32LE(18);
  const height = Math.abs(file.readInt32LE(22));
  const bytes = file.readUInt16LE(28) / 8;
  const row = Math.ceil((width * bytes) / 4) * 4;
  let sum = 0;
  let count = 0;
  for (let y = 0; y < height; y += 16) {
    for (let x = 0; x < width; x += 16) {
      const at = start + y * row + x * bytes;
      sum += file[at] + file[at + 1] + file[at + 2];
      count += 3;
    }
  }
  return sum / count / 255;
}

/**
 * The screen as the flows see it: the accessibility tree VoiceOver gets.
 *
 * A locator is a label (a string matches the whole label, a RegExp searches
 * it) or `{ label, value, type, id, where, first, anywhere }`, `where` being a test on
 * the element's frame (the sidebar and the detail pane of an iPad can hold
 * the same label). A tap wants exactly one match, so a flow cannot tap the
 * wrong one of two; `first: true` takes the topmost. `anywhere: true` also
 * finds what is scrolled off the screen, to check for text a chat moved on from.
 */
export class Ui {
  constructor(axe, udid) {
    this.axe = axe;
    this.udid = udid;
    this.screen = { width: 0, height: 0 };
  }

  /** Reads the active screen (the iPhone Duo has two) and its size in points: after a launch, a rotation or a fold. */
  async measure() {
    // Right after a boot or a fold the two screens can disagree for a moment, which axe refuses.
    const { activeScreen } = await retried(() => this.axe.send('displays'));
    this.screen = { id: activeScreen.id, width: activeScreen.width, height: activeScreen.height };
    return this.screen;
  }

  screenshot(path, ...options) {
    return run('xcrun', ['simctl', 'io', this.udid, 'screenshot', `--display=${this.screen.id}`, ...options, path]);
  }

  async tree() {
    // The accessibility service of a simulator that just booted can take a while.
    return flatten(await retried(() => this.axe.send('describe-ui', '--minimal-keys')));
  }

  onScreen({ x, y, width, height }) {
    const middle = { x: x + width / 2, y: y + height / 2 };
    return width > 0 && height > 0 && middle.x > 0 && middle.y > 0 && middle.x < this.screen.width && middle.y < this.screen.height;
  }

  /** The elements that match, on screen unless the locator says `anywhere`, top to bottom; a match inside a matching parent counts once. */
  async all(locator) {
    const { label, value, type, id, where, anywhere = false } = normalize(locator);
    const found = (await this.tree()).filter((node) => node.frame && (anywhere || (node.visible !== false && this.onScreen(node.frame)))
      && (label === undefined || matches(label, node.label))
      && (value === undefined || matches(value, node.value))
      && (type === undefined || matchesType(type, node))
      && (id === undefined || matches(id, node.id))
      && (where === undefined || where(node.frame)));
    return found
      .filter((node) => !found.some((other) => other !== node && contains(node.frame, other.frame)
        && (!sameFrame(node.frame, other.frame) || found.indexOf(other) > found.indexOf(node))))
      .sort((a, b) => a.frame.y - b.frame.y || a.frame.x - b.frame.x);
  }

  async has(locator) {
    return (await this.all(locator)).length > 0;
  }

  /** Waits for a match and returns it (the topmost of several). */
  async see(locator, { timeout = DEFAULT_TIMEOUT } = {}) {
    const [first] = await poll(async () => {
      const found = await this.all(locator);
      return found.length ? found : null;
    }, { timeout, describe: `${describe(locator)} to show` });
    return first;
  }

  async gone(locator, { timeout = DEFAULT_TIMEOUT } = {}) {
    await poll(async () => !(await this.has(locator)), { timeout, describe: `${describe(locator)} to go away` });
  }

  /** Waits until one enabled match stands still (no transition is moving it) and returns it. */
  async steady(locator, { timeout = DEFAULT_TIMEOUT } = {}) {
    const { first = false } = normalize(locator);
    let last = null;
    let since = 0;
    let why = 'to show';
    return poll(async () => {
      const found = await this.all(locator);
      const [node] = found;
      if (!node || !last || !sameFrame(last.frame, node.frame)) since = Date.now();
      last = node ?? null;
      why = !node ? 'to show' : found.length > 1 && !first ? `to be the only match (${found.length} found: narrow the locator)` : !node.enabled ? 'to be enabled' : 'to stand still';
      if (!node || (found.length > 1 && !first) || !node.enabled) return null;
      return Date.now() - since >= STILL_MS ? node : null;
    }, { timeout, interval: STILL_INTERVAL, describe: () => `${describe(locator)} ${why}` });
  }

  async tap(locator, options) {
    const { x, y } = center(await this.steady(locator, options));
    await this.tapAt(x, y);
  }

  tapAt(x, y) {
    return this.axe.send('tap', '-x', x, '-y', y, '--tap-style', 'physical');
  }

  async longPress(locator, { seconds = 0.8, ...options } = {}) {
    const { x, y } = center(await this.steady(locator, options));
    await this.axe.send('tap', '-x', x, '-y', y, '--hold', seconds);
  }

  /**
   * Focuses a field, replaces what it holds and checks it took the whole
   * text. A busy simulator that was just erased can swallow keys while the
   * field keeps its focus: then the text is typed again, and the run says so.
   * A field that lost its focus meanwhile is the app's doing and fails.
   */
  async fill(locator, text) {
    const { label, where } = normalize(locator);
    for (let attempt = 1; ; attempt += 1) {
      await this.tap(locator);
      await poll(() => this.keyboardShown(), { timeout: 5000, describe: `the keyboard for ${describe(locator)}` });
      await sleep(KEYBOARD_MS);
      await this.poke(MODIFIER.command, letterKey('a'));
      await this.axe.send('key', KEY.backspace);
      await this.type(text);
      try {
        await this.see({ label, where, type: FIELD, value: text }, { timeout: 5000 });
        return;
      } catch (error) {
        if (!(await this.keyboardShown())) throw new Error(`${describe(locator)} lost its focus while "${text}" was typed`, { cause: error });
        if (attempt === 3) throw error;
        console.log(`    note: the simulator dropped keys of "${text}", typing it again`);
      }
    }
  }

  async keyboardShown() {
    return (await this.tree()).some(({ id, frame }) => id === 'inputView' && frame && this.onScreen(frame));
  }

  /** Puts the keyboard away from a one-line field: it covers a sheet opened while it is up. */
  async hideKeyboard() {
    await this.press('return');
  }

  /** Types into the focused field. */
  async type(text) {
    // US key positions, as `Simulator.writeRegion` sets the keyboard.
    const send = (part) => this.axe.send('type', '--layout', 'us', '--', part);
    await send(text[0]);
    await sleep(FIRST_KEY_MS);
    for (let at = 1; at < text.length; at += TYPED_AT_ONCE) {
      await send(text.slice(at, at + TYPED_AT_ONCE));
      await sleep(50);
    }
  }

  poke(modifiers, key) {
    return this.axe.send('key-combo', '--modifiers', modifiers, '--key', key);
  }

  /** A hardware keyboard shortcut: `shortcut('command+shift', 'k')`. */
  shortcut(modifiers, letter) {
    return this.poke(modifiers.split('+').map((name) => MODIFIER[name]).join(','), letterKey(letter));
  }

  press(key) {
    return this.axe.send('key', KEY[key]);
  }

  swipe(from, to, seconds = 0.4) {
    return this.axe.send('swipe', '--start-x', from.x, '--start-y', from.y, '--end-x', to.x, '--end-y', to.y, '--duration', seconds);
  }

  /**
   * Scrolls a column of the screen until the locator's match is well inside
   * it, or on screen where the column ends. `x` is the column's middle.
   */
  async scrollTo(locator, { x = this.screen.width / 2, direction = 'down', attempts = 12 } = {}) {
    const { height } = this.screen;
    const inside = ({ frame }) => frame.y > height * 0.12 && frame.y + frame.height < height * 0.92;
    let last = null;
    for (let i = 0; i < attempts; i += 1) {
      const [node] = await this.all(locator);
      if (node && (inside(node) || (last && sameFrame(last.frame, node.frame)))) return node;
      last = node;
      const down = node ? node.frame.y > height / 2 : direction === 'down';
      const [from, to] = down ? [0.7, 0.4] : [0.4, 0.7];
      await this.swipe({ x, y: height * from }, { x, y: height * to });
      await sleep(350);
    }
    throw new Error(`Scrolled ${attempts} times without reaching ${describe(locator)}`);
  }

  /** The screen's mean brightness, 0 (black) to 1 (white). */
  async brightness() {
    const dir = await mkdtemp(join(tmpdir(), 'todex-e2e-'));
    const path = join(dir, 'screen.bmp');
    try {
      await this.screenshot(path, '--type=bmp');
      return bitmapBrightness(await readFile(path));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Writes the accessibility tree, one element per line. */
  async saveTree(path) {
    await writeFile(path, `${(await this.tree()).filter((node) => node.label || node.value || node.id).map((node) => JSON.stringify(node)).join('\n')}\n`);
  }
}
