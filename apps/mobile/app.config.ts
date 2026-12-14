import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * app.json plus build-time settings:
 * - The Firebase app config for Android push. google-services.json is kept out of the repository
 *   (it is public): EAS builds get it from the GOOGLE_SERVICES_JSON file variable on expo.dev,
 *   local tools from apps/mobile/google-services.json. See docs/push-setup.md.
 * - TRADER_ALLOW_HTTP=1, set only by the `preview-emulator` build profile, lets a release build
 *   reach a gateway over plain HTTP (the development gateway at http://10.0.2.2:8000). Preview and
 *   store builds never set it: they need the gateway behind HTTPS.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const allowHttp = process.env.TRADER_ALLOW_HTTP === '1';
  return {
    ...(config as ExpoConfig),
    android: {
      ...config.android,
      googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? './google-services.json',
    },
    plugins: [
      ...(config.plugins ?? []),
      ...(allowHttp ? [['expo-build-properties', { android: { usesCleartextTraffic: true } }] as [string, unknown]] : []),
    ],
  };
};
