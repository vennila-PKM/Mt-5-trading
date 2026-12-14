import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * app.json plus the Firebase app config for Android push. google-services.json is kept out of the
 * repository (it is public): EAS builds get it from the GOOGLE_SERVICES_JSON file variable on
 * expo.dev, local tools from apps/mobile/google-services.json. See docs/push-setup.md.
 */
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  android: {
    ...config.android,
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON ?? './google-services.json',
  },
});
