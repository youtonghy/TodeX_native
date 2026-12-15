import { FIELD } from '../lib/ui.mjs';

/** The plan: a task created, shown on the board, kept by the backend, deleted. */
export const plan = {
  name: 'plan',
  title: 'Create a task, see it after a relaunch, delete it',
  async run(app) {
    const { ui, t } = app;
    const title = `E2E task ${Date.now() % 100_000}`;
    const card = { label: t('kanban.openTask', { title }), type: 'Button' };
    await app.seeList();

    app.step('open the plan');
    await ui.tap({ label: t('sidebar.kanban'), type: 'Button', where: app.inList });
    app.step('new task');
    await ui.tap({ label: t('kanban.newTask'), type: 'Button', where: app.inDetail, first: true });
    // The title has no accessibility label of its own, unlike the form's other fields: iOS gives none, Android the placeholder.
    await app.fill({ label: new RegExp(`^(${t('kanban.titlePlaceholder')})?$`), type: FIELD, where: app.inDetail }, title);
    await ui.tap({ label: t('kanban.add'), type: 'Button' });
    await ui.see(card);
    await app.screenshot('board');

    app.step('still there after a relaunch');
    await app.relaunch();
    await app.seeList();
    await ui.tap({ label: t('sidebar.kanban'), type: 'Button', where: app.inList });
    await ui.tap(card);

    app.step('delete');
    await ui.tap({ label: t('kanban.taskActions'), type: 'Button', where: app.inDetail });
    await ui.tap({ label: t('kanban.delete') });
    await ui.tap({ label: t('common.delete'), type: 'Button' });
    await ui.gone(card);
  },
};
