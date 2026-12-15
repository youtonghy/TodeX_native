import { AppContext } from './app.mjs';
import { sleep } from './shell.mjs';

/** The flows' moves where Android's way differs from iOS's. */
export class AndroidApp extends AppContext {
  /** The app preloads the keyboard on iOS only, so a field keeps its focus from the start. */
  async fill(locator, text) {
    await this.ui.fill(locator, text);
  }

  async restPosture() {
    await this.ui.usbKeyboard.unplug();
    await super.restPosture();
    // Keys an earlier flow sent end Android's touch mode, and outside it a window gives its first field
    // the focus as it opens, keyboard included. A touch, here on the empty middle of the status bar, brings it back.
    await this.ui.tapAt(this.ui.screen.width / 2, 8);
  }

  /** The system's back, which a Pixel has as a gesture. */
  async back() {
    await this.sim.shell('input keyevent KEYCODE_BACK');
  }

  async fold(posture) {
    await this.sim.setHinge(posture);
    await this.ui.measure();
    await sleep(600);
  }

  /** Unlike on iOS, the sheet's rows are in the accessibility tree. */
  async pickInSheet(label) {
    const sheet = { label: 'Bottom Sheet' };
    const { frame } = await this.ui.steady({ ...sheet, first: true });
    await this.ui.tap({ label, where: (row) => row.y > frame.y });
    await this.ui.gone(sheet);
  }
}
