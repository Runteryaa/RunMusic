const { withAndroidManifest } = require('expo/config-plugins');

/**
 * Removes the legacy Bluetooth location permissions that `react-native-ble-plx`
 * adds to the generated Android manifest.
 *
 * RunMusic only uses BLE for the Connecto remote-control pairing, never to
 * derive a physical location. The app's `minSdkVersion` is 31, so the Android
 * 11-and-below location requirement cannot apply. Removing the entries keeps
 * the Play listing free of any location permission declaration, which is also
 * why `BLUETOOTH_SCAN` is declared with
 * `android:usesPermissionFlags="neverForLocation"`.
 *
 * Keep this plugin registered as the LAST entry of `expo.plugins`: manifest
 * mods run in registration order, so it has to wrap the BLE plugin's mod.
 */
const LOCATION_PERMISSIONS = [
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION',
];

const withNoLocationPermissions = (config) =>
  withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;

    for (const key of ['uses-permission', 'uses-permission-sdk-23']) {
      const entries = manifest[key];
      if (!Array.isArray(entries)) continue;
      manifest[key] = entries.filter(
        (entry) => !LOCATION_PERMISSIONS.includes(entry?.$?.['android:name'])
      );
    }

    return cfg;
  });

module.exports = withNoLocationPermissions;
module.exports.default = withNoLocationPermissions;
