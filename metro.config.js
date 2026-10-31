const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

const projectRoot = __dirname;
// The shared protocol layer is compiled from the sibling checkout's sources,
// the same way TodeX_desktop and TodeX_web consume it.
const protocolRoot = path.resolve(projectRoot, '../TodeX_protocol');
const protocolSrc = path.join(protocolRoot, 'src');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [...(config.watchFolders ?? []), protocolRoot];
// Babel helpers injected into protocol sources (and anything else they
// import) resolve from this app when the sibling checkout lacks them.
config.resolver.nodeModulesPaths = [...(config.resolver.nodeModulesPaths ?? []), path.join(projectRoot, 'node_modules')];

const upstreamResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstreamResolveRequest ?? context.resolveRequest;
  // The protocol's shared test vectors, used by the diagnostics screen.
  if (moduleName.startsWith('@todex/protocol-fixtures/')) {
    return resolve(context, path.join(protocolRoot, 'tests/fixtures', moduleName.slice('@todex/protocol-fixtures/'.length)), platform);
  }
  // HeroUI Native Pro loads Skia only for charts, through an optional require
  // that every Pro component pulls in (their shared internals include the
  // chart base). The app uses no charts, and Skia breaks at load where its
  // native side does not match: Expo Go ships another Skia build ("did not
  // install the worklet serializer helper"), and web needs CanvasKit. So no
  // platform gets it, the same as an app without Skia; using a Pro chart
  // means removing this and running a development build.
  if (moduleName === 'react-native-skia') {
    return { type: 'empty' };
  }
  if (moduleName.startsWith('@todex/protocol/')) {
    return resolve(context, path.join(protocolSrc, moduleName.slice('@todex/protocol/'.length)), platform);
  }
  // Protocol sources import @noble/*: always resolve it from this app, never
  // a second copy under ../TodeX_protocol/node_modules.
  if (moduleName.startsWith('@noble/')) {
    return resolve({ ...context, originModulePath: path.join(projectRoot, 'package.json') }, moduleName, platform);
  }
  return resolve(context, moduleName, platform);
};

module.exports = withUniwindConfig(config, {
  cssEntryFile: './global.css',
  dtsFile: './src/uniwind-types.d.ts',
});
