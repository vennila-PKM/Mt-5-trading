# Known limitations

## MT5 platform access

- **No direct client protocol.** MetaQuotes publishes no API for a third-party app to connect to MT5
  trading servers the way the official app does. All trading goes through the gateway and
  whichever integration route is chosen.
- **Broker server directory.** The official app's server search is not available to third parties.
  Servers are entered by name or chosen from a configured list.
- **News, internal mail and MetaQuotes ID push notifications** are not exposed by the supported
  APIs. Notifications will be the app's own (price and trade alerts); news needs a separate source.
- **Market depth** works only for symbols whose broker publishes depth data.
- **One account per terminal.** The package drives one terminal per process, so a gateway process
  serves one logged-in account at a time. Many simultaneous users need one terminal and gateway
  worker per account.
- **Package API quirk.** MetaTrader5 5.0.6231 accepts trade requests only as keyword arguments,
  unlike MetaQuotes' published examples; found and covered by the live tests.
- **Server time.** MT5 reports times on the trade server's clock, not UTC. The gateway measures the
  offset from live ticks; until it has seen one fresh tick, history ranges are not adjusted.
- **Quote latency.** With the official Python package the gateway has to poll for prices (no push
  callbacks), so updates arrive roughly every 100–250 ms rather than on every tick.

## Development environment

- **Windows Smart App Control** is on for the main development PC and blocks some downloaded
  native Node binaries: `rolldown` (used by Vitest 5), `noxcturnal` (used by Expo's Metro config)
  and the Windows plugin of `react-native-worklets`. Expo bundling still works, as CI does. Tests
  use Node's built-in runner instead of Vitest. Tools added later may hit the same block;
  alternatives are a native-free tool, WSL, or running the step in CI.
- **npm audit** reports a moderate advisory in `minimatch` via `@expo/fingerprint`, a build-time Expo
  tool that is not shipped in the app. npm's only suggested fix downgrades Expo to SDK 52; wait for
  an Expo patch instead.
