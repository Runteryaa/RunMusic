import { PermissionsAndroid, Platform } from 'react-native';

/**
 * Requests required runtime permissions for BLE (Central & Peripheral).
 * Android 12+ (API 31+) requires BLUETOOTH_SCAN, BLUETOOTH_CONNECT and
 * BLUETOOTH_ADVERTISE. The app's `minSdkVersion` is 31, so the legacy
 * `ACCESS_FINE_LOCATION` path for Android 11 and below is unreachable — and
 * the location permissions are explicitly blocked in `app.json`, which keeps
 * the Play listing free of a location declaration.
 */
export async function requestBlePermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return true;
  }

  try {
    const apiLevel = typeof Platform.Version === 'number'
      ? Platform.Version
      : parseInt(String(Platform.Version), 10);

    if (apiLevel < 31) {
      return true;
    }

    const results = await PermissionsAndroid.requestMultiple([
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE,
    ]);

    const scanGranted =
      results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] === PermissionsAndroid.RESULTS.GRANTED;
    const connectGranted =
      results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] === PermissionsAndroid.RESULTS.GRANTED;
    const advertiseGranted =
      results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_ADVERTISE] === PermissionsAndroid.RESULTS.GRANTED;

    return scanGranted && connectGranted && advertiseGranted;
  } catch (err) {
    console.warn('Error requesting BLE permissions:', err);
    return false;
  }
}
