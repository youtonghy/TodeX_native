import { poll, sleep } from './shell.mjs';
import { FIELD } from './ui.mjs';

/** The wide layout's threshold (`components/layout/use-wide-layout.ts`). */
const WIDE_MIN_WIDTH = 640;

/**
 * The app preloads the keyboard 2.5 s after its first frame
 * (`KEYBOARD_PRELOAD_DELAY_MS` in `src/app/_layout.tsx`): a hidden field takes
 * the focus and lets it go, so a field focused before then loses it. Flows
 * type once that is over.
 */
const KEYBOARD_PRELOADED_MS = 5000;

/** An option sheet's rows, from its top to the first one's middle and from one to the next. */
const SHEET_FIRST_ROW = 69;
const SHEET_ROW = 48;

/** What a flow works with: the simulator, its screen, its backend and the moves several flows share. */
export class AppContext {
  constructor({ sim, ui, backend, t, locale, dir, onStep }) {
    this.sim = sim;
    this.ui = ui;
    this.backend = backend;
    this.t = t;
    this.locale = locale;
    this.dir = dir;
    this.onStep = onStep;
    this.pid = null;
    this.shots = 0;
  }

  /** Names what comes next, for the report of a failure. */
  step(name) {
    this.onStep(name);
  }

  /** Two columns: the conversation list beside the screen. */
  get wide() {
    return this.ui.screen.width >= WIDE_MIN_WIDTH;
  }

  /** A phone that unfolds: an iPhone Duo or a Pixel Fold. */
  get foldable() {
    return ['duo', 'fold'].includes(this.sim.kind);
  }

  get sidebarWidth() {
    return this.ui.screen.width >= 1000 ? 320 : 280;
  }

  /** The conversation list's own column (the whole screen on a phone), as a locator's `where`; it follows rotations and folds. */
  get inList() {
    return (frame) => frame.x + frame.width <= (this.wide ? this.sidebarWidth : this.ui.screen.width) + 1;
  }

  /** The screen beside the list (the whole screen on a phone). */
  get inDetail() {
    return (frame) => frame.x >= (this.wide ? this.sidebarWidth : 0) - 1;
  }

  get listCenter() {
    return (this.wide ? this.sidebarWidth : this.ui.screen.width) / 2;
  }

  get detailCenter() {
    return (this.wide ? this.sidebarWidth + this.ui.screen.width : this.ui.screen.width) / 2;
  }

  async relaunch() {
    await this.sim.launch();
    await this.ui.measure();
    this.pid = await poll(() => this.sim.appPid(), { timeout: 20_000, describe: 'the app to run' });
    // The splash screen has no text.
    await this.ui.see({ label: /./, type: /StaticText|Heading|Button/ }, { timeout: 60_000 });
    this.shownAt = Date.now();
  }

  /** Replaces a field's text, once the app is past its keyboard preload. */
  async fill(locator, text) {
    await sleep(Math.max(0, this.shownAt + KEYBOARD_PRELOADED_MS - Date.now()));
    await this.ui.fill(locator, text);
  }

  /** Fails when the app's process is not the one last launched: it crashed, whatever the screen shows now. */
  async assertAlive() {
    const pid = await this.sim.appPid();
    if (this.pid && pid !== this.pid) throw new Error(`The app crashed or was closed (process ${this.pid} is gone${pid ? `, now ${pid}` : ''})`);
  }

  async screenshot(name) {
    this.shots += 1;
    await this.ui.screenshot(`${this.dir}/${String(this.shots).padStart(2, '0')}-${name}.png`);
  }

  /** Every flow starts upright, and the iPhone Duo folded. */
  async restPosture() {
    await this.ui.measure();
    if (this.foldable) await this.fold('closed');
    if (this.ui.screen.width > this.ui.screen.height) await this.rotate('portrait');
  }

  /** The iPhone Duo's hinge: `closed` (the cover screen) or `open`. */
  async fold(posture) {
    await this.ui.axe.send('hinge', 'set', posture);
    await this.ui.measure();
    await sleep(600);
  }

  async rotate(orientation) {
    await this.sim.setOrientation(orientation);
    const landscape = orientation.startsWith('landscape');
    await poll(async () => {
      const { width, height } = await this.ui.measure();
      return width > height === landscape;
    }, { describe: `the screen to turn to ${orientation}` });
    await sleep(600);
  }

  /** Opens a route of the app through its URL scheme. */
  open(route) {
    return this.sim.openUrl(`todex://${route}`);
  }

  /** The list, connected: its search and a seeded workspace, which the iPhone Duo's cover screen has no room for. */
  async seeList() {
    await this.ui.see({ label: this.t('sidebar.searchPlaceholder'), where: this.inList });
    await this.ui.see({ label: /^landing-site/, where: this.inList, anywhere: true }, { timeout: 30_000 });
  }

  workspaceRow(name) {
    return { label: new RegExp(`^${name}(,|$)`), type: 'Button', where: this.inList };
  }

  conversationRow(title) {
    return { label: new RegExp(`^${title}(,|$)`), type: 'Button', where: this.inList };
  }

  /** Leaves the screen on top, by the header's button. */
  async back() {
    await this.ui.tap({ label: this.t('common.back'), type: 'Button' });
  }

  /** Unfolds `workspace` in the list if it is folded, and opens the conversation `title` in it. */
  async openConversation(workspace, title) {
    const { ui } = this;
    const folder = this.workspaceRow(workspace);
    await ui.scrollTo(folder, { x: this.listCenter });
    if ((await ui.steady(folder)).value !== 'expanded') await ui.tap(folder);
    const row = this.conversationRow(title);
    await ui.scrollTo(row, { x: this.listCenter });
    await ui.tap(row);
    await ui.see(this.composer);
  }

  /** The message field, collapsed or open; empty, its label also holds the placeholder. */
  get composer() {
    return { label: new RegExp(`^${this.t('chat.placeholder')}`), type: FIELD, where: this.inDetail };
  }

  /** A draft conversation in `workspace` with the demo agent, from the New conversation page. */
  async newConversation(workspace) {
    const { ui, t } = this;
    await ui.tap({ label: t('sidebar.newConversation'), type: 'Button', where: this.inList });
    const target = { label: new RegExp(`^${workspace}(,|$)`), type: 'Button', where: this.inDetail };
    await ui.see({ ...target, anywhere: true });
    await ui.scrollTo(target, { x: this.detailCenter });
    await ui.tap(target);
    // The page's own button, below the workspaces and agents; the sidebar has one with the same name.
    const start = { label: t('sidebar.newConversation'), type: 'Button', where: this.inDetail };
    await ui.scrollTo(start, { x: this.detailCenter });
    await ui.tap(start);
    await ui.see(this.composer);
  }

  /**
   * Picks an option of an `OptionSheet` (`index` counts its rows). gorhom's
   * sheet shows as one opaque "Bottom Sheet" element, its rows missing from
   * the accessibility tree, so without the row this taps where it is drawn.
   */
  async pickInSheet(label, index) {
    const { ui } = this;
    const sheet = await ui.steady({ label: 'Bottom Sheet' });
    if (await ui.has({ label, where: (frame) => frame.y > sheet.frame.y })) {
      await ui.tap({ label, where: (frame) => frame.y > sheet.frame.y });
    } else {
      await ui.tapAt(sheet.frame.x + sheet.frame.width / 2, sheet.frame.y + SHEET_FIRST_ROW + index * SHEET_ROW);
    }
    await ui.gone({ label: 'Bottom Sheet' });
  }

  /** Types a prompt into the composer and sends it. */
  async send(text) {
    await this.fill(this.composer, text);
    await this.ui.tap({ label: this.t('chat.send'), type: 'Button', where: this.inDetail });
  }
}
