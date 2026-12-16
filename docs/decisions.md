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
| 2026-12-14 | Public address for the gateway through Cloudflare's free plan: a Worker at `trader-gateway.mt5-edge.workers.dev` reaching the gateway PC through Workers VPC and a Cloudflare Tunnel (`edge/`). The gateway keeps running on the Windows PC. | Chosen by the project owner ("everything in Cloudflare, for free"). No domain or open router ports needed. The gateway cannot run on Cloudflare (or Vercel): the MetaTrader5 package needs Windows and a running terminal. Cloudflare can read the traffic, and Workers VPC is a beta. |
| 2026-12-15 | Admin panel for several people: a Cloudflare Worker (`admin/`, `trader-admin.mt5-edge.workers.dev`) behind Cloudflare Access, with sign-in by one-time email code. Roles are viewer, operator and owner; every change is recorded. The panel cannot place orders. | Chosen by the project owner. The free plan covers up to 50 people. Each person signs in as themselves, so access can be removed one person at a time; the gateway token stays a Worker secret. A broker-style back office is impossible with the MetaTrader5 package. |
| 2026-12-10 | Development test account: an automatically created **MetaQuotes-Demo** demo account in the terminal on the development PC | Virtual funds only. Live tests refuse to run on non-demo accounts. |
| 2026-12-16 | The existing Trader app is developed further to look and work like the MT5 mobile app; no new app or repository. No new native modules for this step. | Asked for by the project owner. Without native changes, installed development builds can load the new version directly. |

## Open

1. **App name and branding.** The working name is "Trader".
3. **iOS:** EAS cloud builds need an Apple Developer account for device and store builds.
4. **Repository visibility:** currently public.
5. **Licence:** none chosen. The repository has no LICENSE file.
6. **Production hosting of the gateway:** a Windows VPS with one terminal per active account, plus TLS in front of it. For now the gateway runs on the development PC, reachable through Cloudflare (decision of 2026-12-14). It and the tunnel start at Windows logon (`scripts/windows`). Still open: moving it to a VPS. Options: [gateway-https.md](gateway-https.md).
