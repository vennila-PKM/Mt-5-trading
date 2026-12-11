# Mt-5-trading

A mobile trading terminal for MetaTrader 5 trading accounts, built with React Native (Expo).
All parts of the project (mobile app, trading gateway, shared code, docs) live in this one repository.

> **Status: in development.** Accounts, quotes, charts, trading, history, market depth, price alerts,
> notifications and settings work end to end against a real MT5 terminal (tested on a demo account).
> What is not possible or not built yet is listed in [docs/status.md](docs/status.md) and
> [docs/limitations.md](docs/limitations.md).

This project is not affiliated with or endorsed by MetaQuotes Ltd. "MetaTrader" is a trademark of
MetaQuotes Ltd. The app uses its own name, icons and visual design.

## Layout

```
apps/
  mobile/            React Native app (Expo SDK 58, Expo Router, TypeScript)
  gateway/           Python FastAPI service: official MetaTrader5 package -> MT5 terminal (Windows)
packages/
  trading-core/      pure TypeScript: symbol maths, margin/profit, volume and stop checks, timeframes
docs/                architecture, decisions, status, limitations
.github/workflows/   CI: typecheck, unit tests, Android bundle
```

## Requirements

- Node.js 22.18 or newer (24 recommended). Tests use Node's built-in runner on `.ts` files.
- For running on a device: the Expo Go app, or an Android emulator.
- For the gateway: Windows, Python 3.11+, the MT5 terminal. See [apps/gateway/README.md](apps/gateway/README.md).

## Commands

Run from the repository root:

```bash
npm install          # installs every workspace
npm run typecheck    # all workspaces
npm test             # all workspaces
npm run mobile       # start the Expo dev server for apps/mobile
```

In `apps/mobile`, add packages with `npx expo install <package>` (not `npm install`) so versions
match the Expo SDK.

## Secrets

Never commit broker logins, passwords, API keys or signing keys. `.env` files are git-ignored;
commit only `.env.example` with placeholder values.
