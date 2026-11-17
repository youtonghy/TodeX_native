// Allows cleartext HTTP, which Android blocks by default and which a network
// security config file decides alone (the debug manifest's
// usesCleartextTraffic no longer applies once one exists). TodeX needs it for:
// - backends: paired by an http:// address on the LAN or a VPN (any IP or
//   host name, so no domain list); the sealed channel encrypts everything on
//   top, as on iOS, where NSAllowsLocalNetworking lets the same requests go;
// - the workbench browser's http://127.0.0.1 and http://localhost pages,
//   which the app serves itself (modules/preview-server);
// - Metro in development builds (10.0.2.2 on the emulator, the LAN address
//   on a device).
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const CONFIG = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;

function withLoopbackCleartext(config) {
  config = withDangerousMod(config, ['android', async (mod) => {
    const dir = path.join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'network_security_config.xml'), CONFIG);
    return mod;
  }]);
  return withAndroidManifest(config, (mod) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    application.$['android:networkSecurityConfig'] = '@xml/network_security_config';
    return mod;
  });
}

module.exports = withLoopbackCleartext;
