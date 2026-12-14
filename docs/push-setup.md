# Setting up remote push

The app and gateway code for remote push is in place. A phone can only receive notifications
while the app is closed once these account steps are done. They need the project owner's
accounts and choices, so they are not automated.

**Done for Android** (December 2026): Expo project `@vennila-pkm/trader`, package
`com.vennilapkm.trader`, Firebase project `trader-27182`, FCM V1 key uploaded to Expo. The steps
below are for reference or for setting it up again under other accounts.

What you end up with: an Expo (EAS) project, an Android package name, a Firebase project for
Android delivery, and a development build of the app installed on a phone.

## 1. Choose the Expo account and link the project

The Expo account that owns the project controls builds, push credentials and access tokens.

```powershell
cd apps/mobile
npx eas-cli@latest login
npx eas-cli@latest init
```

`eas init` creates the project on expo.dev and writes its ID into `app.json`
(`expo.extra.eas.projectId`, and `owner`). Commit that change: the project ID is not a secret,
and the app needs it to get a push token.

## 2. Choose the Android package name

Add it to `app.json`, for example `"android": { "package": "com.example.trader" }`. Use a domain
you control. It cannot be changed once the app is published on Google Play.

## 3. Firebase (Android delivery)

Android push goes from Expo through Firebase Cloud Messaging (FCM).

1. In the [Firebase console](https://console.firebase.google.com), create a project (or use an
   existing one) and add an **Android app** with exactly the package name from step 2.
2. Download `google-services.json` into `apps/mobile/` (git ignores it) and give it to EAS:

   ```powershell
   npx eas-cli@latest env:set --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret --environment development --environment preview --environment production
   ```

   The file identifies the Firebase project and contains a Firebase API key. Google does not treat
   that key as secret, but this repository is public, so the file stays out of it.
   `apps/mobile/app.config.ts` points the build at the EAS variable, or at the local file when it
   is not set.
3. In Firebase, **Project settings → Service accounts → Generate new private key**. This JSON file
   is a **secret**: do not put it in the repository (`.gitignore` blocks the usual names, but keep
   it outside the repository folder anyway).
4. Upload it to Expo, which uses it to send through FCM:

   ```powershell
   npx eas-cli@latest credentials
   ```

   Choose Android, the build profile, then Google Service Account and the key for push
   notifications (FCM V1), and upload the file. Afterwards it can be deleted from the PC.

## 4. Build and install the app

```powershell
npx eas-cli@latest build --profile development --platform android
```

The build runs in Expo's cloud and gives a link to an APK. Install it on the phone, then start the
development server on the PC with `npx expo start` and open the project from the installed app.
(Expo Go cannot receive remote push; the Phone notifications screen says so there.)

## 5. Check it works

1. In the app, connect to the gateway and open **Settings → Phone notifications**. Allow
   notifications when Android asks.
2. Under **When the app is closed** the status should say it is on. **Send a test notification**
   sends one through the whole chain (gateway → Expo → Firebase → phone).
3. Close the app, then trigger something on the demo account (for example a price alert close to
   the current price). The notification should arrive.

The gateway lists registered phones at `GET /push/devices` (tokens masked).

## Build settings

- **What is uploaded.** EAS Build uploads the repository folder, filtered by `.easignore` at the
  repository root. EAS does not read the nested `.gitignore` files, so `.easignore` lists
  everything that must stay on the development PC, including the whole `apps/gateway/` folder
  (its virtualenv, data and `.env`). Check an upload with
  `npx eas-cli@latest build:inspect --platform android --profile development --stage archive --output <empty folder>`.
- **Memory.** The free build machines have 16 GB. With Gradle's default settings, compiling the
  native code of Skia, Reanimated and the other libraries ran out of memory and the build stopped
  with "Gradle build daemon disappeared unexpectedly". `eas.json` therefore gives Gradle 3 GB,
  the Kotlin compiler 2 GB and runs one task at a time (two at once still ran out of memory), for every profile.
- **Development builds** are compiled only for `x86_64` (emulators) and `arm64-v8a` (phones from
  the last decade); 32-bit phones need a preview or production build.
- **`preview-emulator`** is a release build for the Android emulator only (`x86_64`), for testing
  what a development build cannot show, such as opening the app from a notification. It sets
  `TRADER_ALLOW_HTTP=1`, which `app.config.ts` turns into `usesCleartextTraffic` so the app can
  reach the development gateway at `http://10.0.2.2:8000`. Never hand this build out: the
  `preview` and `production` profiles do not set the variable and need the gateway behind HTTPS.

## Gateway settings

In `apps/gateway/.env`:

| Setting | Default | Meaning |
|---|---|---|
| `GATEWAY_PUSH` | `on` | `off` stops all remote push |
| `GATEWAY_PUSH_CONTENT` | `full` | `full`: symbol, volume, prices and results in the notification. `generic`: only the kind of event ("Trade", "Price alert"), details stay in the app. Expo, Google and the lock screen see what is sent |
| `EXPO_ACCESS_TOKEN` | empty | Only if **enhanced push security** is turned on for the project on expo.dev. Secret: keep it only in `.env` |

## iOS

iOS needs an Apple Developer account. `eas build --platform ios` then creates the push key with
Apple when asked. Not set up or tested.
