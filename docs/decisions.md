# Decisions

## Made

| Date | Decision | Why |
|---|---|---|
| 2026-12-09 | Mobile app in React Native with Expo (SDK 58), Expo Router, TypeScript | Chosen by the project owner. Expo is the setup the React Native docs recommend, and EAS cloud builds make iOS possible without a local Mac. |
| 2026-12-09 | npm workspaces monorepo in this single repository | Requirement: one repository for every component. npm workspaces need no extra tooling. |
| 2026-12-09 | Unit tests on Node's built-in runner (`node --test`) | No extra dependency. Vitest 5 could not run on the main development PC, where Windows Smart App Control blocks its native binary (see [limitations.md](limitations.md)). |
| 2026-12-09 | Own app name, icons and colour scheme; screen structure and trading workflows follow MT5 mobile conventions | MetaQuotes' name, logos and artwork are its trademarks and copyrighted assets; app stores reject look-alikes; and exact MT5 look-alike apps are a known vehicle for trading scams. |

## Open

1. **MT5 integration route** (blocks the gateway and every live-data screen):
   - Official `MetaTrader5` Python package driving MT5 terminals on a Windows host (one terminal per linked account).
   - A third-party hosted terminal API (e.g. MetaApi): paid, not a MetaQuotes product.
   - MT5 Manager/Server API: available only through a broker partnership.
2. **App name and branding.** The working name is "Trader".
3. **Admin panel:** needed or not.
4. **iOS:** EAS cloud builds need an Apple Developer account for device and store builds.
5. **Repository visibility:** currently public.
6. **Licence:** none chosen. The repository has no LICENSE file.
