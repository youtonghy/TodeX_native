/** First launch to a connected, filled list: the way every user starts. */
export const pair = {
  name: 'pair',
  title: 'Add a backend by address, verify the device, see its workspaces',
  setup: true,
  async run(app) {
    const { ui, t, backend } = app;
    const address = { label: t('settings.serverUrl'), type: /TextField/ };

    app.step('welcome');
    await ui.see(t('backends.welcomeTitle'), { timeout: 30_000 });
    await app.screenshot('welcome');
    await ui.tap({ label: t('settings.addBackend'), type: 'Button' });

    app.step('an address nothing answers at');
    await app.fill(address, 'http://127.0.0.1:9');
    await ui.tap({ label: t('common.continue'), type: 'Button' });
    await ui.see(t('backends.errUnreachable', { origin: 'http://127.0.0.1:9' }));

    app.step('the demo backend’s address');
    await app.fill(address, backend.url);
    await ui.tap({ label: t('common.continue'), type: 'Button' });

    app.step('request verification');
    await ui.tap({ label: t('pair.request'), type: 'Button' });
    await ui.see(t('pair.waiting'));
    await app.screenshot('verification-code');
    await backend.approve();

    app.step('approved');
    await ui.see(t('pair.approved'));
    await ui.tap({ label: t('pair.done'), type: 'Button' });
    await ui.see({ label: t('sidebar.searchPlaceholder'), where: app.inList });

    app.step('seeded conversations arrive over a reconnected link');
    // The seeder needs this device's history key on the backend, which the app registers once connected.
    await ui.see({ label: t('conversations.empty'), anywhere: true }, { timeout: 30_000 });
    await backend.seed();
    await app.seeList();
    await app.screenshot('list');
  },
};
