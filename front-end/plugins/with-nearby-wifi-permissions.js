const { withAndroidManifest } = require('@expo/config-plugins');

module.exports = function withNearbyWifiPermissions(config) {
  return withAndroidManifest(config, (configWithManifest) => {
    const manifest = configWithManifest.modResults.manifest;
    const permissions = manifest['uses-permission'] || [];
    const nearby = permissions.find((item) => item.$?.['android:name'] === 'android.permission.NEARBY_WIFI_DEVICES');
    if (nearby) nearby.$['android:usesPermissionFlags'] = 'neverForLocation';

    const location = permissions.find((item) => item.$?.['android:name'] === 'android.permission.ACCESS_FINE_LOCATION');
    if (location) location.$['android:maxSdkVersion'] = '32';

    manifest['uses-permission'] = permissions;
    return configWithManifest;
  });
};
