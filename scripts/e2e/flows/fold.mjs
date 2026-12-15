/** iPhone Duo: folding switches between one column and two, in place. */
export const fold = {
  name: 'duo-fold',
  title: 'Unfold and fold with a conversation open',
  devices: ['duo'],
  async run(app) {
    const { ui, t } = app;
    const search = t('sidebar.searchPlaceholder');
    const reply = { label: /Next I would check the composer/ };
    await app.seeList();
    await app.openConversation('landing-site', 'Hero section copy');
    await app.screenshot('folded');

    app.step('unfold: the list joins the conversation');
    await app.fold('open');
    await ui.see({ label: search, where: app.inList });
    await ui.see({ ...reply, where: app.inDetail });
    await app.screenshot('unfolded');

    app.step('fold: the conversation alone');
    await app.fold('closed');
    await ui.gone(search);
    await ui.see(reply);
    await ui.tap({ label: t('common.back'), type: 'Button' });
    await ui.see(search);
  },
};
