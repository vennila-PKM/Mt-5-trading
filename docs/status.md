# Feature status

Legend: **done** = built and tested · **not started** = screen shows "Not implemented yet" ·
**blocked** = waiting on an open decision in [decisions.md](decisions.md).

| Area | Status | Notes |
|---|---|---|
| Monorepo, CI | done | typecheck, unit tests, Android bundle |
| App shell: tabs, light/dark theme | done | follows system theme |
| trading-core maths | done | 27 unit tests |
| Gateway | blocked | integration route not chosen |
| Accounts: login, demo/real, multiple, switching, server selection | blocked | needs gateway |
| Quotes | blocked | needs gateway |
| Charts | blocked | needs gateway for bars; rendering library to be chosen |
| Trade: market/pending orders, SL/TP, modify, close, partial close | blocked | needs gateway |
| History | blocked | needs gateway |
| Market depth | blocked | needs gateway, and broker must publish depth |
| News, mail messages, MetaQuotes ID push | see limitations | not exposed by the supported APIs |
| Alerts / notifications (own) | not started | |
| Settings | not started | |
