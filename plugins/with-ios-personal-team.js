// Leaves expo-widgets' pod out of the app's autolinking. Used by app.config.js
// for builds signed by a free Personal Team (TODEX_IOS_PERSONAL_TEAM=1), which
// Apple gives no App Groups: expo-widgets needs one to hand the Live Activity
// layout to its extension, so those builds drop the plugin, and without the
// pod `requireOptionalNativeModule('ExpoWidgets')` is null and the app hides
// the Live Activity (src/platform/liveActivity.ios.ts).
const { withPodfile } = require('expo/config-plugins');

const USE_EXPO_MODULES = /^(\s*)use_expo_modules!\s*$/m;

module.exports = function withIosPersonalTeam(config) {
  return withPodfile(config, (mod) => {
    const contents = mod.modResults.contents;
    if (!USE_EXPO_MODULES.test(contents)) {
      throw new Error('with-ios-personal-team: the Podfile has no plain `use_expo_modules!` line to exclude expo-widgets from');
    }
    mod.modResults.contents = contents.replace(USE_EXPO_MODULES, "$1use_expo_modules!(exclude: ['expo-widgets'])");
    return mod;
  });
};
