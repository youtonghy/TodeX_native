import { poll } from '../lib/shell.mjs';
import { translator } from '../lib/strings.mjs';

const openSettings = (app, t = app.t) => app.ui.tap({ label: t('app.settings'), type: 'Button', where: app.inList });

const appearance = {
  name: 'settings-appearance',
  title: 'The app follows the system’s light and dark mode',
  async run(app) {
    const { ui } = app;
    await app.seeList();
    const turns = async (name, test) => {
      await poll(async () => test(await ui.brightness()), { describe: `the screen to turn ${name}` });
      await app.screenshot(name);
    };
    app.step('light');
    await turns('light', (level) => level > 0.7);
    app.step('dark');
    await app.sim.setAppearance('dark');
    await turns('dark', (level) => level < 0.3);
    app.step('light again');
    await app.sim.setAppearance('light');
    await turns('light-again', (level) => level > 0.7);
  },
};

const language = {
  name: 'settings-language',
  title: 'Search the settings, switch the language and back',
  async run(app) {
    const { ui, t } = app;
    const other = app.locale === 'zh-CN' ? 'en' : 'zh-CN';
    const name = other === 'en' ? 'English' : '简体中文';
    const translated = translator(other);
    const row = (text, inLanguage) => ({ label: new RegExp(`^${text('common.language')}, ${inLanguage}$`), type: 'Button' });
    await app.seeList();
    await openSettings(app);

    app.step('search');
    const search = { label: t('settingsPage.search'), type: /TextField/ };
    await app.fill(search, 'zzzz');
    await ui.see(t('settingsPage.noMatch', { query: 'zzzz' }));
    await ui.tap({ label: t('sidebar.clearSearch'), type: 'Button', where: app.inDetail });
    // Put the keyboard away: it covers a sheet opened while it is up.
    await ui.press('return');

    app.step(`switch to ${other}`);
    await ui.tap(row(t, t('common.language.auto')));
    await app.pickInSheet(name, ['auto', 'en', 'zh-CN'].indexOf(other));
    // Not checked in place: `useT` returns the same function in every language,
    // so texts the React Compiler memoized keep the old one until a restart.
    await app.relaunch();
    await openSettings(app, translated);
    await ui.see(row(translated, name));
    await app.screenshot('switched');

    app.step('switch back');
    await ui.tap(row(translated, name));
    await app.pickInSheet(translated('common.language.auto'), 0);
    await app.relaunch();
    await app.seeList();
  },
};

export { appearance, language };
