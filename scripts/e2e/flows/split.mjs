import { sleep } from '../lib/shell.mjs';

/** iPad and Pixel Tablet: two columns, rotation and the hardware keyboard. */

const layout = {
  name: 'split-rotation',
  title: 'Sidebar and detail stay side by side through rotation',
  devices: ['ipad', 'tablet'],
  async run(app) {
    const { ui, t } = app;
    const search = { label: t('sidebar.searchPlaceholder'), where: app.inList };
    const reply = { label: /Next I would check the composer/ };
    await app.seeList();
    await app.openConversation('landing-site', 'Hero section copy');

    for (const orientation of ['portrait', 'landscapeLeft', 'portraitUpsideDown', 'landscapeRight']) {
      app.step(orientation);
      await app.rotate(orientation);
      await ui.see({ ...search, where: app.inList });
      await ui.see({ ...reply, where: app.inDetail });
      await ui.see(app.composer);
      await app.screenshot(orientation);
    }

    app.step('collapse and expand the sidebar');
    await ui.tap({ label: t('app.collapseSidebar'), type: 'Button' });
    await ui.gone(search);
    await ui.tap({ label: t('app.expandSidebar'), type: 'Button' });
    await ui.see(search);
  },
};

const keyboard = {
  name: 'split-keyboard',
  title: 'Hardware keyboard shortcuts and Return to send',
  devices: ['ipad', 'tablet'],
  async run(app) {
    const { ui, t } = app;
    const search = { label: t('sidebar.searchPlaceholder'), where: app.inList };
    await app.seeList();

    app.step('⌘B folds and unfolds the sidebar');
    await ui.shortcut('command', 'b');
    await ui.gone(search);
    await ui.shortcut('command', 'b');
    await ui.see(search);

    app.step('⇧⌘K opens the plan');
    await ui.shortcut('command+shift', 'k');
    await ui.see({ label: t('kanban.display'), where: app.inDetail });

    app.step('⌘N starts a conversation');
    await ui.shortcut('command', 'n');
    await ui.see({ label: t('schedule.agent'), where: app.inDetail });

    app.step('Return sends');
    await app.openConversation('landing-site', 'Hero section copy');
    await app.fill(app.composer, 'Sent with Return');
    await sleep(300);
    await ui.press('return');
    await ui.see({ label: /^(?!.*Here is what).*Sent with Return/, type: 'StaticText', where: app.inDetail, anywhere: true });
  },
};

export const split = [layout, keyboard];
