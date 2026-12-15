/** The backend away: the cached list and conversation, then a reconnect. */
export const offline = {
  name: 'offline',
  title: 'Cached history without the backend, then a reconnect',
  async run(app) {
    const { ui, backend } = app;
    const reply = { label: /Next I would check the composer/, where: app.inDetail };
    app.step('open once, so the history is cached');
    await app.seeList();
    await app.openConversation('landing-site', 'Hero section copy');
    await ui.see(reply);

    app.step('cold start without the backend');
    await backend.stop();
    try {
      await app.relaunch();
      await app.seeList();
      await app.openConversation('landing-site', 'Hero section copy');
      await ui.see(reply);
      await app.screenshot('offline');
    } finally {
      await backend.restart();
    }

    app.step('a message gets through once it is back');
    await app.send('Back online');
    await ui.see({ label: /Here is what I found about .*Back online/, where: app.inDetail, anywhere: true }, { timeout: 60_000 });
  },
};
