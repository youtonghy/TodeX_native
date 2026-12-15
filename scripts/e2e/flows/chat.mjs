/** Talking to the agent. The fixture agent's prompts PERMISSION, HANG and FAIL shape the turn (see scripts/demo-backend.mjs). */

const reply = {
  name: 'chat-reply',
  title: 'Start a conversation, send a prompt, read the reply',
  async run(app) {
    const { ui } = app;
    await app.seeList();
    app.step('draft in a workspace');
    await app.newConversation('ml-notes');
    app.step('send');
    await app.send('Say hello from the e2e run');
    app.step('the reply, to its last line');
    await ui.see({ label: /Next I would check the composer/, where: app.inDetail }, { timeout: 30_000 });
    await app.screenshot('reply');
    // It can push the prompt off a phone's screen, where Android drops it from the tree.
    await ui.scrollTo({ label: /^Say hello from the e2e run$/, where: app.inDetail }, { x: app.detailCenter, direction: 'up' });
  },
};

const permission = {
  name: 'chat-permission',
  title: 'Approve a tool call the agent asks for',
  async run(app) {
    const { ui, t } = app;
    await app.seeList();
    await app.newConversation('ml-notes');
    app.step('a prompt that asks for permission');
    await app.send('PERMISSION');
    const file = { label: /hello\.txt/, where: app.inDetail, first: true };
    await ui.see(file, { timeout: 30_000 });
    await app.screenshot('permission-card');
    app.step('allow');
    // The fixture agent names the option itself, so it is not translated.
    const allow = { label: 'Allow', type: 'Button', where: app.inDetail };
    // A card taller than its share scrolls to its buttons by itself, but on Android not every time.
    const { frame } = await ui.steady(file);
    if (!(await ui.has(allow))) await ui.swipe({ x: app.detailCenter, y: frame.y + frame.height / 2 }, { x: app.detailCenter, y: frame.y - 200 });
    await ui.tap(allow);
    await ui.gone(allow);
    app.step('the turn ends');
    await ui.gone({ label: t('chat.stop'), type: 'Button' }, { timeout: 30_000 });
  },
};

const stop = {
  name: 'chat-stop',
  title: 'Stop a running turn',
  async run(app) {
    const { ui, t } = app;
    const stopButton = { label: t('chat.stop'), type: 'Button', where: app.inDetail, first: true };
    await app.seeList();
    await app.newConversation('ml-notes');
    app.step('a prompt that never ends');
    await app.send('HANG');
    await ui.see(stopButton, { timeout: 30_000 });
    app.step('stop');
    await ui.tap(stopButton);
    await ui.gone(stopButton, { timeout: 30_000 });
  },
};

const failure = {
  name: 'chat-failure',
  title: 'A failed turn says why and offers Retry',
  async run(app) {
    const { ui, t } = app;
    await app.seeList();
    await app.newConversation('ml-notes');
    app.step('a prompt that fails');
    await app.send('FAIL the e2e agent gave up');
    await ui.see({ label: t('chat.retry'), type: 'Button', where: app.inDetail }, { timeout: 30_000 });
    await ui.see({ label: /^(?!FAIL).*the e2e agent gave up/, where: app.inDetail });
    await app.screenshot('failed-turn');
  },
};

export const chat = [reply, permission, stop, failure];
