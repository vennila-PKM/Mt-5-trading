# Architecture

## Components

```
 ┌──────────────────────┐   HTTPS (REST)    ┌────────────────────────┐   official API   ┌──────────────┐
 │ apps/mobile          │ ────────────────▶ │ apps/gateway (FastAPI) │ ───────────────▶ │ MT5 trading  │
 │ React Native / Expo  │ ◀──────────────── │ auth, sessions, orders │ ◀─────────────── │ server       │
 │                      │   WebSocket       │ quotes stream, history │                  │ (broker)     │
 └─────────┬────────────┘   (quotes, P/L)   └────────────────────────┘                  └──────────────┘
           │ imports
 ┌─────────▼────────────┐
 │ packages/trading-core│  pure TS, no I/O, used by the app
 └──────────────────────┘
```

- **Mobile app** (`apps/mobile`): all UI. Never talks to an MT5 server directly, because there is no
  public client protocol for that. It authenticates to the gateway and holds only a session token
  (in secure storage), never the broker password after the account is linked.
- **Gateway** (`apps/gateway`, Python): the only component that touches MT5. It drives an MT5
  terminal on the same Windows machine through MetaQuotes' official `MetaTrader5` package.
  Responsibilities: log in and switch trading accounts, stream quotes and account state, validate
  and send orders, read history, and check price alerts and trade activity in the background
  (kept in a JSON file on the gateway machine and pushed to the app over the stream, and to
  registered phones through Expo's push service when the app is closed). Every order is pre-checked (`order_check`) and then sent
  (`order_send`) to the trade server; the gateway never fakes a fill and passes MT5's result codes
  through to the app. API reference: [apps/gateway/README.md](../apps/gateway/README.md).
- **trading-core** (`packages/trading-core`): calculations that must give the same answer
  everywhere: price and volume normalisation, spread, floating profit and margin per MT5
  calculation mode, SL/TP and pending-price checks, the 21 MT5 timeframes. The trade server stays
  authoritative; these functions are for live display and for catching form errors before an
  order is sent.

## Mobile app structure

- Expo Router, file-based routes in `apps/mobile/src/app/`. The `(tabs)` group holds the five
  primary sections: Quotes, Chart, Trade, History, Settings.
- Non-route code lives outside `src/app/`: `src/components`, `src/theme`, and later `src/api`
  (gateway client) and `src/state`.
- Theme: `usePalette()` follows React Native's colour scheme. Settings stores System / Light / Dark
  and applies it to the whole app with `Appearance.setColorScheme`. App settings
  live in `src/lib/settings.ts` (read at start, saved in the device's secure storage).

## Monorepo tooling

- npm workspaces (`apps/*`, `packages/*`), one lockfile at the root.
- The root `overrides` pins `react` and `react-native` so the monorepo holds exactly one copy of
  each. `react` must equal the version React Native's bundled renderer was built with.
  When upgrading the Expo SDK, take the versions from `node_modules/expo/bundledNativeModules.json`,
  update `apps/mobile/package.json` and the root overrides together, then delete `node_modules` and
  `package-lock.json` and reinstall (npm keeps old resolutions from the lockfile otherwise).
- `trading-core` is consumed as TypeScript source (no build step). Imports use explicit `.ts`
  extensions so the same files run under Node's test runner, `tsc` and Metro.
