# Feature status

Legend: **done** = built and tested · **API ready** = the gateway serves it (tested against a live
demo account) but the app screen is not built · **not started** = screen shows "Not implemented yet".

| Area | Gateway | App | Notes |
|---|---|---|---|
| Monorepo, CI | n/a | done | typecheck, unit tests, Android bundle, gateway tests |
| App shell: tabs, light/dark theme | n/a | done | follows the phone, or light / dark chosen in Settings |
| trading-core maths | n/a | done | 109 unit tests (incl. price formatting, order-form validation, history, chart, depth, alert and settings maths) |
| Gateway connection screen | n/a | done | URL + access token in the device's secure storage, checked against `/status` before saving |
| Accounts: login, switching, balance / equity / margin | done | done | one account per terminal at a time; password never stored, only login / server / name of known accounts |
| Server selection | partial | not started | server typed by name; no broker directory search (see limitations) |
| Quotes: symbols, search, add / remove, details, live bid / ask | done | done | search runs on the gateway (the demo broker lists 13,000+ symbols); stream polls every 250 ms |
| Charts: candles / bars / line, all 21 timeframes, live updates | done | done | drawn with Skia; drag to scroll, pinch to zoom, hold for a crosshair with OHLC; older bars load on scroll (up to 5,000); position, SL / TP and pending-order lines; symbol, timeframe and type remembered. Tested in the app on the demo account (pinch zoom covered by unit tests only, see limitations) |
| Trade: market + pending orders, SL/TP, modify, close, partial close | done | done | positions and pending orders stream live; margin check from the terminal before sending; every action confirmed. Tested in the app on the demo account: market buy, SL/TP, partial + full close, buy limit place / modify / cancel. See limitations for what is not covered |
| History: positions, orders, deals, deposits / withdrawals, date and symbol filter | done | done | closed positions rebuilt from their deals; period results (deposits, withdrawals, profit, swap, commission, balance change); today / 7 / 30 / 90 days or a custom range; times on the trade-server clock |
| Market depth | done | done | price ladder with volume and running totals, buy / sell volume balance, refreshed twice a second; opened from symbol details or the chart. Only where the broker publishes depth: on MetaQuotes-Demo forex symbols have it, stock CFDs do not, and the app says so. Tested in the app on the demo account (EURUSD, USDJPY, AMD) |
| News, mail messages, MetaQuotes ID push | not possible | n/a | not exposed by the package |
| Alerts / notifications (own) | done | done | price alerts (bid or ask, at or above / below, fire once) checked by the gateway every second, also while the app is closed; notifications for fills, stop loss / take profit, stop out, partial close, pending orders placed / cancelled / rejected / expired, deposits and withdrawals; list with unread badge; shown on the phone while the app runs. Tested in the app on the demo account |
| Remote push (notifications while the app is closed) | done | done (Android) | gateway sends through Expo's push service to the phones registered for the account, only the kinds each phone chose; full or generic content (`GATEWAY_PUSH_CONTENT`); retries, delivery receipts, unregistered phones dropped. Set up for Android (Expo project `@vennila-pkm/trader`, Firebase). Tested with a development build on the Android emulator and the demo account: registration, test notification, a price alert arriving while the app was closed, tapping it with the app in the background and, in a release build, with the app closed, per-kind and off switches. Not checked: iOS. Setup: [push-setup.md](push-setup.md) |
| Gateway HTTPS | done | done | optional built-in HTTPS (`GATEWAY_TLS_CERT` / `GATEWAY_TLS_KEY`, checked at start-up); refuses plain HTTP off loopback unless `GATEWAY_ALLOW_INSECURE_HTTP=1`; the app uses `https://` and `wss://`. Tested with a self-signed certificate against the demo account. Hosting not chosen yet: [gateway-https.md](gateway-https.md) |
| Settings | done | done | theme (system / light / dark); chart display (OHLC line, grid, ask line, trade levels, tick volumes); trading (default volume, maximum deviation, one-tap trading with a Sell / Buy panel on the chart); notifications; about (app version, terminal build, Algo Trading, ping, server clock). Tested in the app on the demo account |
