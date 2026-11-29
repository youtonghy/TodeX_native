const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

const projectRoot = __dirname;
// The shared protocol layer is compiled from the sibling checkout's sources,
// the same way TodeX_desktop and TodeX_web consume it.
const protocolRoot = path.resolve(projectRoot, '../TodeX_protocol');
const protocolSrc = path.join(protocolRoot, 'src');
// beUI Pro's licensed component source lives in the private sibling checkout
// ../todex-beui and is compiled the same way.
const beuiRoot = path.resolve(projectRoot, '../todex-beui');

const config = getDefaultConfig(projectRoot);

config.watchFolders = [...(config.watchFolders ?? []), protocolRoot, beuiRoot];
// Babel helpers injected into protocol and beUI sources (and anything else
// they import) resolve from this app: neither sibling has node_modules.
config.resolver.nodeModulesPaths = [...(config.resolver.nodeModulesPaths ?? []), path.join(projectRoot, 'node_modules')];

const upstreamResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const resolve = upstreamResolveRequest ?? context.resolveRequest;
  // The protocol's shared test vectors, used by the diagnostics screen.
  if (moduleName.startsWith('@todex/protocol-fixtures/')) {
    return resolve(context, path.join(protocolRoot, 'tests/fixtures', moduleName.slice('@todex/protocol-fixtures/'.length)), platform);
  }
  if (moduleName.startsWith('@todex/protocol/')) {
    return resolve(context, path.join(protocolSrc, moduleName.slice('@todex/protocol/'.length)), platform);
  }
  if (moduleName.startsWith('@todex/beui/')) {
    return resolve(context, path.join(beuiRoot, moduleName.slice('@todex/beui/'.length)), platform);
  }
  // Protocol sources import @noble/*, and beUI's import React, Reanimated and
  // friends: always resolve them from this app, never a second copy under a
  // sibling (../todex-beui/node_modules is a link for the type checker that
  // may point at another checkout's node_modules).
  const fromBeui = context.originModulePath.startsWith(beuiRoot + path.sep) && !moduleName.startsWith('.');
  if (fromBeui || moduleName.startsWith('@noble/')) {
    return resolve({ ...context, originModulePath: path.join(projectRoot, 'package.json') }, moduleName, platform);
  }
  return resolve(context, moduleName, platform);
};

module.exports = withUniwindConfig(config, {
  cssEntryFile: './global.css',
  dtsFile: './src/uniwind-types.d.ts',
});
