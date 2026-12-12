const fs = require('fs/promises');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
} = require('@expo/config-plugins');

const NETWORK_SECURITY_CONFIG = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">192.168.4.1</domain>
  </domain-config>
</network-security-config>
`;

function withAquasenseEsp32Cleartext(config) {
  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    const application = manifest.application?.[0];

    if (!application) {
      throw new Error('AquaSense Android application manifest entry was not found.');
    }

    application.$ = application.$ || {};
    application.$['android:networkSecurityConfig'] =
      '@xml/aquasense_network_security_config';
    application.$['android:usesCleartextTraffic'] = 'true';

    return modConfig;
  });

  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const xmlDirectory = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml'
      );

      await fs.mkdir(xmlDirectory, { recursive: true });
      await fs.writeFile(
        path.join(xmlDirectory, 'aquasense_network_security_config.xml'),
        NETWORK_SECURITY_CONFIG,
        'utf8'
      );

      return modConfig;
    },
  ]);

  return config;
}

module.exports = withAquasenseEsp32Cleartext;
