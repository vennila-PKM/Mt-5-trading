# Feature status

Legend: **done** = built and tested · **API ready** = the gateway serves it (tested against a live
demo account) but the app screen is not built · **not started** = screen shows "Not implemented yet".

| Area | Gateway | App | Notes |
|---|---|---|---|
| Monorepo, CI | n/a | done | typecheck, unit tests, Android bundle, gateway tests |
| App shell: tabs, light/dark theme | n/a | done | follows system theme |
| trading-core maths | n/a | done | 27 unit tests |
| Accounts: login, switching, balance / equity / margin | API ready | not started | one account per terminal at a time |
| Server selection | partial | not started | server typed by name; no broker directory search (see limitations) |
| Quotes: symbols, search, add / remove, details, live bid / ask | API ready | not started | stream polls every 250 ms |
| Charts: bars for all 21 timeframes | API ready | not started | chart rendering library to be chosen |
| Trade: market + pending orders, SL/TP, modify, close, partial close | API ready | not started | live-tested on demo: open, SL/TP, partial + full close, pending place/modify/cancel, server rejection of invalid stops |
| History: deals, orders, deposits / withdrawals, date filter | API ready | not started | balance operations are deals of type 2 (DEAL_TYPE_BALANCE); ranges shifted onto the trade-server clock |
| Market depth | API ready | not started | only where the broker publishes depth |
| News, mail messages, MetaQuotes ID push | not possible | n/a | not exposed by the package |
| Alerts / notifications (own) | not started | not started | |
| Settings | n/a | not started | |
