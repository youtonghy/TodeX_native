// app.json holds the config. TODEX_IOS_PERSONAL_TEAM=1 (`pnpm ios:personal`)
// prebuilds for a free Personal Team, which has no App Groups: the Live
// Activity (expo-widgets, its extension and app group) is left out, and so is
// appleTeamId, so `expo run:ios` picks the signing team itself and passes
// -allowProvisioningUpdates, renewing the team's 7-day profile.
module.exports = ({ config }) => {
  if (process.env.TODEX_IOS_PERSONAL_TEAM !== '1') return config;
  const { appleTeamId: _appleTeamId, ...ios } = config.ios ?? {};
  const plugins = (config.plugins ?? []).filter((plugin) => (Array.isArray(plugin) ? plugin[0] : plugin) !== 'expo-widgets');
  return { ...config, ios, plugins: [...plugins, './plugins/with-ios-personal-team'] };
};
