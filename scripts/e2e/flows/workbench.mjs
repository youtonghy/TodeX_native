/** The workbench beside (or over) a conversation: a terminal in the backend's PTY and the workspace's files. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { poll, sleep } from '../lib/shell.mjs';

export const workbench = {
  name: 'workbench',
  title: 'Read a workspace file and run a command in a terminal tab',
  async run(app) {
    const { ui, t, backend } = app;
    const workspace = join(backend.dir, 'workspaces', 'landing-site');
    await writeFile(join(workspace, 'notes.txt'), 'Written by the e2e run.\n');
    await app.seeList();
    await app.openConversation('landing-site', 'Hero section copy');
    const files = { label: t('workbench.tabFiles'), type: 'Button', where: app.inDetail };
    const open = { label: t('app.openAside'), type: 'Button' };
    // Beside the conversation on a wide screen it can be open already.
    await poll(async () => await ui.has(open) || ui.has(files), { describe: 'the workbench or its button' });
    if (await ui.has(open)) await ui.tap(open);

    app.step('the Files tab');
    // An empty workbench offers the tabs itself; later ones come from the + menu.
    await ui.tap(files);
    await ui.tap({ label: /notes\.txt/ });
    await ui.see({ label: /Written by the e2e run/ });
    await app.screenshot('file');

    app.step('a Terminal tab');
    await ui.tap({ label: t('workbench.newTab'), type: 'Button' });
    await ui.tap({ label: t('workbench.tabTerminal'), where: app.inDetail });
    // xterm draws on a canvas, so the command's proof is the file it leaves on the backend's machine.
    // The page has no accessibility element either: it lies below the pane's buttons.
    await ui.see({ label: t('workbench.stopTerminal'), type: 'Button' });
    const { frame } = await ui.steady({ label: t('xterm.clear'), type: 'Button' });
    // Nothing tells when the page has loaded, and a tap before that is lost.
    await poll(async () => {
      await ui.tapAt(frame.x - 60, frame.y + 160);
      await sleep(1500);
      return ui.keyboardShown();
    }, { timeout: 20_000, describe: 'the terminal to take the focus' });
    await ui.type('echo terminal-ok > terminal.txt');
    await ui.press('return');
    await poll(() => readFile(join(workspace, 'terminal.txt'), 'utf8').then((text) => text.trim() === 'terminal-ok', () => false), { describe: 'the command to write terminal.txt' });
    await app.screenshot('terminal');
  },
};
