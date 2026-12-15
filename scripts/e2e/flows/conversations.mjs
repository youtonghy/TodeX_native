/** Reading what is there: the tree, a decrypted conversation, search. */
export const conversations = {
  name: 'conversations',
  title: 'Open a conversation from the list and search titles',
  async run(app) {
    const { ui, t } = app;
    await app.seeList();

    app.step('open a conversation');
    await app.openConversation('landing-site', 'Hero section copy');
    await ui.see({ label: /Check the page on a narrow screen/, where: app.inDetail, anywhere: true });
    await ui.see({ label: /Next I would check the composer/, where: app.inDetail });
    await app.screenshot('conversation');

    app.step('back to the list');
    if (app.wide) await ui.see({ label: t('sidebar.searchPlaceholder'), where: app.inList });
    else await ui.tap({ label: t('common.back'), type: 'Button' });
    await ui.scrollTo({ label: t('sidebar.searchPlaceholder'), where: app.inList }, { x: app.listCenter, direction: 'up' });

    app.step('search');
    await app.fill({ label: t('sidebar.searchPlaceholder'), where: app.inList }, 'attention');
    await ui.see({ ...app.conversationRow('Summarise attention paper'), anywhere: true });
    await ui.gone({ ...app.conversationRow('Hero section copy'), anywhere: true });

    app.step('a search without matches');
    await app.fill({ label: t('sidebar.searchPlaceholder'), where: app.inList }, 'zzzz');
    await ui.see({ label: t('conversations.noMatches', { query: 'zzzz' }), anywhere: true });
    await ui.tap(t('sidebar.clearSearch'));
    await ui.see({ ...app.workspaceRow('landing-site'), anywhere: true });
  },
};
