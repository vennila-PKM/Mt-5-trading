# Setting up remote push

The app and gateway code for remote push is in place. A phone can only receive notifications
while the app is closed once these account steps are done. They need the project owner's
accounts and choices, so they are not automated.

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
2. Download `google-services.json` into `apps/mobile/` and add
   `"googleServicesFile": "./google-services.json"` to the `android` section of `app.json`.
   This file identifies the Firebase project and is safe to commit.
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
