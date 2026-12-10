# Architecture

## Components

```
 ┌──────────────────────┐   HTTPS (REST)    ┌────────────────────────┐   official API   ┌──────────────┐
 │ apps/mobile          │ ────────────────▶ │ apps/gateway (planned) │ ───────────────▶ │ MT5 trading  │
 │ React Native / Expo  │ ◀──────────────── │ auth, sessions, orders │ ◀─────────────── │ server       │
 │                      │   WebSocket       │ quotes stream, history │                  │ (broker)     │
 └─────────┬────────────┘   (quotes, P/L)   └────────────────────────┘                  └──────────────┘
           │ imports
 ┌─────────▼────────────┐
 │ packages/trading-core│  pure TS, no I/O, shared by app and (if TypeScript) gateway
 └──────────────────────┘
```

- **Mobile app** (`apps/mobile`): all UI. Never talks to an MT5 server directly, because there is no
  public client protocol for that. It authenticates to the gateway and holds only a session token
  (in secure storage), never the broker password after the account is linked.
- **Gateway** (`apps/gateway`, not built yet): the only component that touches MT5. Its
  implementation depends on the integration route (see [decisions.md](decisions.md)).
  Responsibilities: link and switch trading accounts, stream quotes and account state, validate
  and send orders, and read history. Every order goes to the trade server; the gateway never
  fakes a fill and passes the server's result codes through to the app.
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
- Theme follows the system light/dark setting via `usePalette()`; a manual override comes with the
  Settings module.

## Monorepo tooling

- npm workspaces (`apps/*`, `packages/*`), one lockfile at the root.
- The root `overrides` pins `react` and `react-native` so the monorepo holds exactly one copy of
  each. `react` must equal the version React Native's bundled renderer was built with.
  When upgrading the Expo SDK, take the versions from `node_modules/expo/bundledNativeModules.json`,
  update `apps/mobile/package.json` and the root overrides together, then delete `node_modules` and
  `package-lock.json` and reinstall (npm keeps old resolutions from the lockfile otherwise).
- `trading-core` is consumed as TypeScript source (no build step). Imports use explicit `.ts`
  extensions so the same files run under Node's test runner, `tsc` and Metro.
