# Gateway

Connects the mobile app to MT5 trading accounts through MetaQuotes' official
[`MetaTrader5`](https://pypi.org/project/MetaTrader5/) Python package, which drives an MT5
terminal installed on the same Windows machine.

```
mobile app ──HTTPS / WebSocket──▶ gateway (FastAPI) ──MetaTrader5 package──▶ terminal64.exe ──▶ broker trade server
```

## Requirements

- Windows, with the MT5 terminal installed (from metaquotes.net or your broker).
- Python 3.11+.
- In the terminal: log in to the trading account and, to place orders, switch on **Algo Trading**
  (toolbar button). Without it the trade server refuses orders sent by the gateway (retcode 10027).

## Setup

```powershell
cd apps/gateway
python -m venv .venv
.venv\Scripts\python -m pip install -e ".[dev]"
copy .env.example .env      # then set GATEWAY_API_TOKEN (see the comment in the file)
.venv\Scripts\python -m gateway
```

The API listens on `127.0.0.1:8000` by default. With `GATEWAY_DOCS=1` in `.env`, interactive docs are at `http://127.0.0.1:8000/docs`. They answer without a token, so leave them off on a gateway that can be reached from outside.

To start the gateway (and with it the MT5 terminal) at every Windows logon and restart it if it stops:
`scripts/windows/install-autostart.ps1`. See [scripts/windows/README.md](../../scripts/windows/README.md).

### HTTPS

The gateway serves HTTPS itself when `GATEWAY_TLS_CERT` and `GATEWAY_TLS_KEY` name a PEM
certificate chain and its unencrypted key. It checks the pair at start-up. It refuses to serve plain
HTTP on any address other than loopback unless `GATEWAY_ALLOW_INSECURE_HTTP=1` is set. A reverse
proxy in front of `127.0.0.1` needs neither setting. Options for reaching the gateway from a phone:
[docs/gateway-https.md](../../docs/gateway-https.md).

## API

Every route except `GET /health` needs `Authorization: Bearer <GATEWAY_API_TOKEN>`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/status` | terminal connection and current account; `features` lists what this version adds (`close_by`, `expiration`) |
| POST | `/session/login` | log the terminal into an account `{login, password, server}` (password is passed through, not stored) |
| GET | `/account` | balance, equity, margin, free margin, margin level, leverage, currency |
| GET | `/symbols?group=&q=&limit=&watched=` | symbol list. `group`: MT5 group filter, e.g. `*USD*`. `q`: search name and description, ranked exact > prefix > contains > description. `limit`: 1–1000. `watched=true`: Market Watch only, with bid / ask / daily low / high / change |
| GET | `/symbols/{name}` | full symbol properties plus `spec`, shaped like `SymbolSpec` in `packages/trading-core` |
| PUT / DELETE | `/symbols/{name}/watch` | add to / remove from Market Watch |
| GET | `/symbols/{name}/tick` | latest bid / ask |
| GET | `/symbols/{name}/rates?timeframe=H1&count=500&start=0` | bars, any of the 21 MT5 timeframes |
| GET | `/symbols/{name}/book` | market depth: `{available, levels}`; subscribes the terminal on first call, `available: false` if the broker does not publish depth |
| DELETE | `/symbols/{name}/book` | release the terminal's depth subscription |
| GET | `/positions`, `/orders` | open positions, pending orders |
| POST | `/orders/check` | margin and validity of an order from the trade server, without placing it. `margin` is the whole account's margin after the order (as in MT5), `margin_added` what this order adds to it, `margin_order` what it needs on its own |
| POST | `/orders` | place a market or pending order; optional `request_id` (see below). Pending orders: optional `expiration` (`gtc`, `day`, `specified`, `specified_day`) with `expiration_time`, seconds on the trade server's clock |
| GET | `/trade-requests/{request_id}` | what became of an order or close: `{state, result, error}`, `state` one of `done`, `refused`, `pending`, `unconfirmed`, `unknown` |
| PATCH / DELETE | `/orders/{ticket}` | modify / cancel a pending order; without `expiration` it keeps the one it has |
| PATCH | `/positions/{ticket}` | set stop loss / take profit |
| POST | `/positions/{ticket}/close` | close in full, or in part with `{volume}`; optional `{deviation}` in points overrides `GATEWAY_DEVIATION_POINTS`; optional `request_id` |
| POST | `/positions/{ticket}/close-by` | close against an opposite position `{opposite, request_id}` (hedging accounts); what is left of the larger stays open |
| GET | `/history/deals`, `/history/orders` | `?from=&to=` (ISO dates, UTC; default last 30 days) |
| GET / POST | `/alerts` | price alerts of the current account; create with `{symbol, field: bid\|ask, condition: above\|below, price, comment}` (fires once, then switches off) |
| PATCH / DELETE | `/alerts/{id}` | change or delete an alert; `{enabled: true}` re-arms a fired one |
| GET | `/notifications?limit=100` | `{unread, items}` newest first: triggered alerts and trade events of the current account |
| POST | `/notifications/read` | mark `{ids}` read, or all without a body |
| DELETE | `/notifications` | delete the current account's notifications (alerts are kept) |
| GET | `/push/devices` | `{enabled, content, devices}`: remote push setting and the phones registered for the current account (tokens masked; each has a stable `id`) |
| POST | `/push/devices` | register this phone for the current account `{token, kinds: {priceAlerts, trades, orders, balance}}`; `token` is an Expo push token |
| POST | `/push/devices/remove` | stop push to `{token}` |
| POST | `/push/test` | send a test notification to `{token}`; returns Expo's ticket (`409` when push is off) |
| POST | `/push/devices/{id}/remove` | stop push to the phone with this `id` (used by the admin panel, which never sees full tokens) |
| GET | `/admin/overview` | terminal status plus gateway health: uptime, terminal reconnects, push, active alerts, unread notifications |
| GET | `/admin/logs?source=gateway\|gateway-launcher\|tunnel\|tunnel-launcher&lines=200` | last lines of a log from `scripts/windows` (`GATEWAY_LOG_DIR`, default `%LOCALAPPDATA%\Trader\logs`), with tokens blanked out |
| WS | `/stream` | live ticks, account, positions, pending orders and new notifications (protocol in `api.py`) |

**Times.** Like MT5 itself, every `time` / `time_msc` field is the trade server's local time written
as a Unix timestamp (MetaQuotes-Demo runs 2 hours ahead of UTC). `/status` returns
`server_time_offset_s` (server clock minus UTC); subtract it to get UTC. The `from` / `to`
parameters of the history routes are taken as UTC and converted by the gateway.

Errors keep the terminal's and trade server's own codes:

| HTTP | Body `error` | Meaning |
|---|---|---|
| 400 | `login_failed` | wrong account login, password or server |
| 400 | `invalid_order` | malformed request, caught before reaching the server |
| 404 | `not_found` | unknown symbol, position or order |
| 422 | `trade_rejected` | `stage` is `check` (terminal pre-check) or `send` (trade server); `retcode` and `comment` are MT5's |
| 502 | `trade_unconfirmed` | the order was handed to MT5, which did not say what became of it: it may have been executed |
| 502 | `terminal` | terminal not reachable or other terminal error, with MT5's `code` |

Every order is pre-checked with `order_check` and then sent with `order_send`. Only the trade
server's success codes (10008 placed, 10009 done, 10010 partially done) count as success.

**Lost answers.** An order can reach the trade server while its answer is lost on the way back to the
phone. With a `request_id` (8 to 64 letters, digits, `_` or `-`, new for each order) the gateway sends
an order once: a repeat with the same id returns the first result with `duplicate: true`. An order that
was refused, or that never left the gateway, may be repeated with the same id. Outcomes are kept in
memory for a day, and the id is also written on the MT5 order as its magic number, so it is recognised
after a gateway restart too (orders and deals of the last two days).

**Alerts and notifications.** A background task checks price alerts and looks for new deals and
pending-order changes every second, whether or not an app is connected. They are stored in `GATEWAY_DATA_DIR` (default `apps/gateway/data`, git-ignored).

**Remote push.** Each new notification is also sent, through Expo's push service
(`exp.host`), to the phones registered for its account that chose its kind. Up to 100 messages per
request; network errors, 429 and 5xx are retried with backoff; delivery receipts are checked 15
minutes later, and phones Expo reports as `DeviceNotRegistered` are dropped. Settings in `.env`:
`GATEWAY_PUSH` (`on` / `off`), `GATEWAY_PUSH_CONTENT` (`full`: symbol, volume, prices and results;
`generic`: only the kind of event), `EXPO_ACCESS_TOKEN` (only when the Expo project has enhanced
push security on; secret). Setting up the app side: [docs/push-setup.md](../../docs/push-setup.md).

## Tests

```powershell
.venv\Scripts\python -m pytest                       # unit tests (stand-in MT5 module, any OS)
$env:MT5_LIVE_TEST="1"; .venv\Scripts\python -m pytest tests/test_live_terminal.py
$env:MT5_LIVE_TRADE="1"                              # additionally place / modify / close demo orders
$env:PUSH_LIVE_TEST="1"; .venv\Scripts\python -m pytest tests/test_live_push.py   # Expo's push API, invalid token only
```

Live tests use whatever account the terminal is logged into (or `MT5_TEST_LOGIN` /
`MT5_TEST_PASSWORD` / `MT5_TEST_SERVER`), and stop immediately if it is not a **demo** account.

## Limits of this approach

- One terminal process serves one account at a time; `/session/login` switches it. Serving many
  users at once needs one terminal + gateway worker per account (not built yet).
- The package has no push API: the stream polls the terminal every 250 ms.
- The package does not recover when its link to the terminal breaks (errors -10001 to -10005, e.g.
  after the terminal updates and restarts). The gateway re-attaches by itself (`Terminal.reconnect_if_lost`,
  checked every second and after any request that fails this way, at most every 5 seconds). The
  failed request itself is not repeated.
- Not exposed by the package: news, internal mail, MetaQuotes ID push notifications.
- The server-time offset is measured from the newest Market Watch tick. Until one fresh tick has
  been seen (e.g. gateway started while markets are closed) it is unknown and history ranges are
  not shifted.
- Package 5.0.6231 takes trade requests only as keyword arguments (`order_check(**request)`),
  unlike MetaQuotes' published examples. See the comment in `terminal.py`.
