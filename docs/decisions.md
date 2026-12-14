# Decisions

## Made

| Date | Decision | Why |
|---|---|---|
| 2026-12-09 | Mobile app in React Native with Expo (SDK 58), Expo Router, TypeScript | Chosen by the project owner. Expo is the setup the React Native docs recommend, and EAS cloud builds make iOS possible without a local Mac. |
| 2026-12-09 | npm workspaces monorepo in this single repository | Requirement: one repository for every component. npm workspaces need no extra tooling. |
| 2026-12-09 | Unit tests on Node's built-in runner (`node --test`) | No extra dependency. Vitest 5 could not run on the main development PC, where Windows Smart App Control blocks its native binary (see [limitations.md](limitations.md)). |
| 2026-12-09 | Own app name, icons and colour scheme; screen structure and trading workflows follow MT5 mobile conventions | MetaQuotes' name, logos and artwork are its trademarks and copyrighted assets; app stores reject look-alikes; and exact MT5 look-alike apps are a known vehicle for trading scams. |
| 2026-12-10 | MT5 integration through the official `MetaTrader5` Python package: `apps/gateway`, a FastAPI service on Windows driving an installed MT5 terminal | Chosen by the project owner. Official and free; real execution and history. Alternatives were a paid third-party terminal API (MetaApi) or a broker-only Manager API. |
| 2026-12-11 | Remote push through Expo's push service (`expo-notifications` in the app, the gateway posts to Expo's HTTP API) | One API for Android (Firebase) and iOS (Apple), no Firebase SDK in the gateway. Expo sees notification content; `GATEWAY_PUSH_CONTENT=generic` keeps trade details out of it. |
| 2026-12-11 | Expo project `@vennila-pkm/trader` on the `vennila-pkm` Expo account; Android package `com.vennilapkm.trader`; a new Firebase project for Android push; push content stays `full` | Chosen by the project owner. The package name cannot change once the app is on Google Play. |
| 2026-12-10 | Development test account: an automatically created **MetaQuotes-Demo** demo account in the terminal on the development PC | Virtual funds only. Live tests refuse to run on non-demo accounts. |

## Open

1. **App name and branding.** The working name is "Trader".
2. **Admin panel:** needed or not.
3. **iOS:** EAS cloud builds need an Apple Developer account for device and store builds.
4. **Repository visibility:** currently public.
5. **Licence:** none chosen. The repository has no LICENSE file.
6. **Production hosting of the gateway:** a Windows VPS with one terminal per active account, plus TLS in front of it. Still open: where it runs (this PC or a VPS), the domain name, and internet vs VPN only. The gateway supports each option; see [gateway-https.md](gateway-https.md).
