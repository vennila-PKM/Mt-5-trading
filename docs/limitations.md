# Known limitations

## MT5 platform access

- **No direct client protocol.** MetaQuotes publishes no API for a third-party app to connect to MT5
  trading servers the way the official app does. All trading goes through the gateway and
  whichever integration route is chosen.
- **Broker server directory.** The official app's server search is not available to third parties.
  Servers are entered by name or chosen from a configured list.
- **News, internal mail and MetaQuotes ID push notifications** are not exposed by the supported
  APIs. Notifications are the app's own (price alerts and trade events); news needs a separate source.
- **Market depth** works only for symbols whose broker publishes depth data. The package gives no
  reason when a symbol has none (it fails while reporting success), so the app can only say the
  broker does not publish it.
- **One account per terminal.** The package drives one terminal per process, so a gateway process
  serves one logged-in account at a time. Many simultaneous users need one terminal and gateway
  worker per account.
- **Package API quirk.** MetaTrader5 5.0.6231 accepts trade requests only as keyword arguments,
  unlike MetaQuotes' published examples; found and covered by the live tests.
- **Server time.** MT5 reports times on the trade server's clock, not UTC. The gateway measures the
  offset from live ticks; until it has seen one fresh tick, history ranges are not adjusted.
- **Quote latency.** With the official Python package the gateway has to poll for prices (no push
  callbacks), so updates arrive roughly every 100–250 ms rather than on every tick.

## Trading

- **Algo Trading must be on** in the MT5 terminal the gateway runs. The gateway trades through the
  terminal's programming interface, which the trade server refuses while that switch is off. The
  app checks it and explains when orders would be refused.
- **Expiration and Close by need a current gateway.** The app offers them only when the gateway lists
  `expiration` and `close_by` in `/status`: an older one would ignore the expiration and place the
  order good till cancelled. Close by also needs a hedging account and an opposite position.
- **Slippage and filling.** The maximum deviation is one setting for all symbols (Settings → Trading;
  empty uses the gateway's `GATEWAY_DEVIATION_POINTS`). Trade servers apply it only to symbols with
  instant or request execution. The filling mode is not chosen: the gateway picks one the symbol
  allows (fill-or-kill, then immediate-or-cancel, then return).
- **No confirmation.** When the answer to an order or close is lost, the app asks the gateway what became
  of it for about 12 seconds. If that fails as well it says that the order may have gone through. Sending
  the same order again within 10 minutes cannot place it twice, also after leaving the screen, but not
  after the app was restarted or when the volume, prices or symbol were changed: that is a new order.
- **One-tap trading** skips the confirmation step for new orders (order form and the chart's Sell /
  Buy panel) once switched on and accepted. Closing and cancelling still ask. Changed prices are sent
  when Modify is pressed, on the chart as on the other screens.
- **Not built:** trailing stops, and swiping rows on the Trade tab. A trailing stop in MT5 runs inside the desktop
  terminal, not on the trade server, so it would need the gateway to implement it.
- **Validation in the app is advisory.** The form warns about volume, price side and stops level,
  but the trade server decides; its rejection message is shown as-is with a hint for common codes.

## History

- **Closed positions are rebuilt from deals**, as the terminal does. A position opened before the
  chosen period shows without its open time and price; widen the period to see them. On netting
  accounts a reversal (in/out deal) is counted as a close, so such positions are approximate.
- **Periods** are counted on the phone's clock (today since local midnight, or the last 7 / 30 / 90
  days); the gateway moves the range onto the trade server's clock. Times shown are server time.

## Charts

- **Bars come from the trade server.** The app updates the newest bar's close, high and low from live
  bids, and fetches new bars from the gateway when a bar's period ends (at most once every two
  seconds); it never makes bars up. Bars are bid prices, as in MT5. Volumes are tick volumes (the
  number of price changes in a bar); real traded volume is not drawn.
- **History still downloading.** The terminal answers from the history it has on disk and downloads the
  rest afterwards, so a chart can first load with bars missing. The app asks again after 2, 7 and 22
  seconds while there are holes (other than weekends). Bars that arrive later show when the chart is
  opened again.
- **Indicators are computed in the app** from the loaded bars, with MT5's published formulas. Averages that
  depend on all earlier bars (exponential, smoothed) can differ slightly from the terminal at the old
  end of the loaded history.
- **Trade lines** are drawn only while their price is inside the visible range; the scale stretches to
  include them only for the order or position being changed. Changing a level is always: select it,
  drag it, press Modify. Nothing is sent while dragging.
- **Not built:** Market Profile, indicators applied to other indicators, several charts at once, a
  landscape layout, and MT5's less common drawing objects (Gann, Elliott, arrows, text). Drawings and
  indicators are kept on the phone, not shared with the terminal.
- **Pinch zoom** is checked by unit tests of the zoom maths; the Android emulator's input tool sends
  only single touches, so the two-finger gesture itself has not been tried on a device yet.

## Market depth

- **Refreshed by polling.** The package has no depth callbacks, so the app asks the gateway twice a
  second while the screen is open, and the gateway releases the terminal's subscription when the
  screen closes. Changes between two refreshes are not seen.
- **Volumes are shown as the broker sends them**, without conversion to lots (MetaQuotes-Demo sends
  forex depth in units of the base currency).
- **The book and the quote are separate feeds.** The book's best prices can differ from the bid / ask
  quote for a moment, so the screen shows the quote spread and the book spread separately.
- **Not built:** placing or modifying orders from the ladder (one-click trading from depth).

## Alerts and notifications

- **Checked by the gateway once a second.** Price alerts compare the latest bid or ask, so a price
  that touches the level between two checks and leaves again is missed. Trade events are found by
  comparing deals and pending orders with the previous check; the time shown is when the gateway
  noticed the event, not the deal time. The first time the gateway watches an account it only
  records the deals already there: earlier ones are not reported. After that it remembers which
  deals it has reported (in `notifications.json`), so deals of the last two days made while the
  gateway was stopped or watching another account are reported when it comes back. Pending orders
  are compared only while the gateway runs: orders placed and removed while it was stopped are
  not reported.
- **Kept on the gateway machine** in `GATEWAY_DATA_DIR/notifications.json` (latest 500 per account).
  Alerts and notifications belong to the account they were made on.
- **Phone notifications while the app runs** come from its live connection (in the foreground, or
  in the background until Android stops the app). Alerts still fire on the gateway and are listed
  when the app opens.
- **Remote push is set up for Android only**, and needs an app built with EAS (development, preview
  or store build). Expo Go cannot receive it and says so on the Phone notifications screen. iOS
  needs an Apple Developer account. Steps in [push-setup.md](push-setup.md).
- **Tapping a notification in a development build** when the app was closed opens the app on its
  first tab, because the developer launcher restarts the app with its own link and the tap is lost.
  Release builds open the Notifications screen (checked with the `preview-emulator` build).
- **Remote push goes through Expo's push service**, then Google's (Android) or Apple's. With the
  default `GATEWAY_PUSH_CONTENT=full` the symbol, volume, prices and results are in the
  notification, so these services and the phone's lock screen see them; `generic` sends only the
  kind of event. Delivery is best effort: a phone that is off or offline may get it late or not at
  all, and the list in the app stays the record.
- **One registration per phone and account.** A phone is registered for the account the app is
  connected to; switching account in the app moves it. Push stops for a phone when the app turns
  phone notifications off, disconnects from the gateway, or Expo reports the phone as unregistered
  (app uninstalled).
- **Expo Go.** Expo Go cannot create the app's own notification channel, so notifications use Expo
  Go's default channel there. Tapping a notification should open the Notifications screen, but on
  the test emulator Expo Go did not come to the front when one was tapped; this needs checking in a
  development build.

- **Reconnecting to the terminal.** When the gateway's link to the MT5 terminal breaks (MT5 errors
  -10001 to -10005, seen when the terminal updated itself and restarted), the gateway re-attaches
  within about a second, and starts the terminal again if it is not running; while the terminal
  stays down it tries every 5 seconds. A request that hits the broken link fails with a terminal
  error and is not repeated, because an order whose answer was lost may still have reached the
  trade server: check positions and orders before sending it again.

## Settings

- **Theme and system dialogs.** Choosing Light or Dark changes every app screen. In Expo Go,
  Android's own dialogs (order confirmations, alerts) keep following the phone's light / dark
  setting; whether a development build applies the choice to them too has not been checked.
- **Settings are per device**, kept in the phone's secure storage, not on the gateway.

## Network

- **Phones need HTTPS with a publicly trusted certificate.** Release builds block plain HTTP and
  do not trust self-signed certificates. The gateway is reachable from anywhere through
  Cloudflare at `https://trader-gateway.mt5-edge.workers.dev` ([edge/README.md](../edge/README.md)),
  but only while the development PC, the gateway, the MT5 terminal and the tunnel are all running.
  They start at Windows logon (`scripts/windows/install-autostart.ps1`), so after a restart someone
  must log in. They also stop while the PC sleeps. See [gateway-https.md](gateway-https.md).
- **Cloudflare sees the traffic.** It terminates HTTPS before the tunnel, so the access token,
  account data and orders are readable on its servers. Workers VPC, which links the Worker to the
  tunnel, is a beta; its free use may change.
- **Unstable network on the development PC.** On 2026-12-14 its internet dropped twice in an hour,
  for up to 45 seconds. Each time the tunnel reconnected by itself, and so did the app's live stream.
- **Connection lost without notice.** The app takes 8 seconds without data as a lost connection, says that
  prices are not updating, and reconnects (at most 10 seconds between attempts). Logging in to another
  account can keep the gateway busy for longer than that, so the notice can appear then too.
- **No limit on login attempts.** The access token (32+ random characters) is what stops guessing.
- **A renewed certificate** given to the gateway itself (`GATEWAY_TLS_CERT`) takes effect only
  after a gateway restart. A reverse proxy does not have this limitation.

## Admin panel

- **One account at a time.** It shows the account logged in to the gateway PC's terminal, like the
  app.
- **Cannot place orders or log in** to other accounts. Closing positions, cancelling orders,
  alerts and removing phones are the only changes.
- **Sign-in needs Cloudflare Access** (Zero Trust Free: up to 50 people). Cloudflare asks for
  payment details during setup, but does not charge for the Free plan.
- **Times** of positions, orders and deals are shown in the trade server's clock, as MT5 records
  them.

## Development environment

- **Windows Smart App Control** is on for the main development PC and blocks some downloaded
  native Node binaries: `rolldown` (used by Vitest 5), `noxcturnal` (used by Expo's Metro config)
  and the Windows plugin of `react-native-worklets`. Expo bundling still works, as CI does. Tests
  use Node's built-in runner instead of Vitest. Tools added later may hit the same block;
  alternatives are a native-free tool, WSL, or running the step in CI.
- **npm audit** reports a moderate advisory in `minimatch` via `@expo/fingerprint`, a build-time Expo
  tool that is not shipped in the app. npm's only suggested fix downgrades Expo to SDK 52; wait for
  an Expo patch instead.
