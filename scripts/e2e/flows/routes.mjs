/**
 * Every page that opens without parameters, through the app's URL scheme,
 * with its title: a page that throws or lost its route shows here first. The
 * screenshots double as a visual record of a run.
 */
const ROUTES = [
  ['home', 'sidebar.home'],
  ['new', 'sidebar.newConversation'],
  ['terminal', 'ssh.title'],
  ['kanban', 'sidebar.kanban'],
  ['arrange', 'sidebar.arrange'],
  ['notifications', 'notify.center'],
  ['usage', 'usage.title'],
  ['workspaces/edit', 'app.workspaceCreateTitle'],
  ['backends', 'settings.backendConnections'],
  ['backends/add', 'settings.addBackend'],
  ['settings', 'app.settings'],
  ['settings/appearance', 'settings.appearance'],
  ['settings/features', 'settings.features'],
  ['settings/terminal-keybar', 'settingsPage.terminalKeybar'],
  ['settings/history-cleanup', 'cleanup.todexTitle'],
  ['settings/mesh', 'mesh.title'],
  ['settings/cli', 'app.cliManager'],
  ['settings/accounts', 'cliPage.tabAccounts'],
  ['settings/smart-work-mode', 'smart.title'],
  ['settings/agent-presets', 'agentPresets.title'],
  ['settings/agent-ssh', 'settingsPage.agentSsh'],
  ['settings/agent-desktop', 'agentDesktop.title'],
  ['settings/agent-calling', 'agentCalling.title'],
  ['settings/config-sync', 'configSync.title'],
  ['settings/about', 'app.about'],
];

export const routes = {
  name: 'routes',
  title: 'Every page opens by its link and shows its title',
  async run(app) {
    const { ui, t } = app;
    await app.seeList();
    for (const [route, title] of ROUTES) {
      app.step(`todex://${route}`);
      await app.open(route);
      // The native header's title; the same words can also be a row of the page or the sidebar.
      await ui.see({ label: t(title), where: (frame) => app.inDetail(frame) && frame.y + frame.height < 180 });
      await app.assertAlive();
      await app.screenshot(route.replaceAll('/', '-'));
    }
  },
};
