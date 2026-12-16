"""Thread-safe adapter around the official MetaTrader5 Python package.

The package drives one MT5 terminal per process and is not safe to call from several
threads at once, so every call goes through one lock. Results are converted to plain
dicts and lists so they can be returned as JSON.
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from typing import Any

from . import trading

log = logging.getLogger(__name__)

# MT5 calculation modes that packages/trading-core implements, keyed by SYMBOL_CALC_MODE_* value.
CALC_MODES = {
    0: "forex",
    1: "futures",
    2: "cfd",
    3: "cfd_index",
    4: "cfd_leverage",
    5: "forex_no_leverage",
}

# Trade-server clock offsets are whole multiples of 30 minutes. A tick is "fresh" enough to
# measure the offset when it lands within this many seconds of such a multiple.
OFFSET_STEP_S = 1800
OFFSET_TOLERANCE_S = 300
OFFSET_RECHECK_S = 60

# MetaTrader5 error codes for a broken link between this process and the terminal (IPC send,
# receive, initialize, connect, timeout). The package does not recover by itself: every call then
# fails until initialize() runs again. Seen when the terminal updated itself and restarted.
LINK_ERRORS = frozenset({-10001, -10002, -10003, -10004, -10005})
RECONNECT_INTERVAL_S = 5.0

# last_error() after a lookup that worked but found nothing: RES_S_OK and RES_E_NOT_FOUND.
NOTHING_FOUND = frozenset({1, -4})
NO_CONNECTION = 10031  # TRADE_RETCODE_CONNECTION

# order_send failed before anything was sent (RES_E_INVALID_PARAMS); any other failure leaves it open.
NOT_SENT_ERRORS = frozenset({-2})
# TRADE_RETCODE_TIMEOUT and TRADE_RETCODE_CONNECTION: the server's answer did not arrive.
UNCONFIRMED_RETCODES = frozenset({10012, 10031})

SYMBOL_LIST_FIELDS = ("name", "description", "path", "digits", "visible", "select", "currency_base", "currency_profit")
# Extra fields for the quotes list: daily range, change since the previous close, trading status.
QUOTE_FIELDS = ("point", "bid", "ask", "bidhigh", "bidlow", "price_change", "spread", "time", "trade_mode")


DAY_FIELDS = ("bidhigh", "bidlow", "price_change")


def search_symbols(symbols: Any, query: str) -> list[Any]:
    q = query.strip().lower()
    if not q:
        return sorted(symbols, key=lambda s: s.name)
    ranked = []
    for s in symbols:
        name = s.name.lower()
        if name == q:
            rank = 0
        elif name.startswith(q):
            rank = 1
        elif q in name:
            rank = 2
        elif q in (s.description or "").lower():
            rank = 3
        else:
            continue
        ranked.append((rank, s.name, s))
    ranked.sort(key=lambda r: (r[0], r[1]))
    return [r[2] for r in ranked]


class TerminalError(Exception):
    """The terminal reported an error (MetaTrader5 ``last_error()``)."""

    def __init__(self, code: int, message: str):
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message


class TradeUnconfirmed(TerminalError):
    """An order was handed to MT5, but MT5 did not say what became of it: it may have been executed."""


class NotFound(Exception):
    pass


class TradeRejected(Exception):
    """The trade server, or the terminal's pre-check, refused the request."""

    def __init__(self, retcode: int, comment: str, request: dict[str, Any], stage: str):
        super().__init__(f"{stage} rejected: {retcode} {comment}")
        self.retcode = retcode
        self.comment = comment
        self.request = request
        self.stage = stage


def plain(value: Any) -> Any:
    """Convert MetaTrader5 result objects (named tuples, numpy records) into JSON-ready values."""
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if hasattr(value, "_asdict"):
        return {k: plain(v) for k, v in value._asdict().items()}
    dtype = getattr(value, "dtype", None)
    if dtype is not None and dtype.names:
        return [{name: plain(row[name].item()) for name in dtype.names} for row in value]
    if hasattr(value, "item") and callable(value.item):  # numpy scalar
        return value.item()
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    return value


class Terminal:
    def __init__(
        self,
        mt5: Any,
        *,
        path: str | None = None,
        deviation: int = 20,
        clock: Callable[[], float] = time.time,
    ):
        self.mt5 = mt5
        self._path = path
        self._deviation = deviation
        self._clock = clock
        self._lock = threading.RLock()
        self._offset_s: int | None = None
        self._offset_checked_at = float("-inf")
        self._reconnect_tried_at = float("-inf")
        self.reconnects = 0

    # -- plumbing ---------------------------------------------------------------------------

    def _error(self) -> TerminalError:
        code, message = self.mt5.last_error()
        error = TerminalError(int(code), str(message))
        if error.code in LINK_ERRORS:
            # The failed request is not repeated (an order whose answer was lost may still have
            # reached the trade server); re-attaching lets the next request through.
            self.reconnect_if_lost()
        return error

    def _call(self, name: str, *args: Any, **kwargs: Any) -> Any:
        """Call a MetaTrader5 function; ``None`` means failure and raises TerminalError."""
        with self._lock:
            result = getattr(self.mt5, name)(*args, **kwargs)
            if result is None:
                raise self._error()
            return result

    def _find(self, name: str, *args: Any, what: str, **kwargs: Any) -> Any:
        """Like _call, but an empty or missing result means "not found", unless MT5 reports an error:
        without its terminal the gateway cannot tell, and must not say a position is gone."""
        with self._lock:
            result = getattr(self.mt5, name)(*args, **kwargs)
            if result is None and int(self.mt5.last_error()[0]) not in NOTHING_FOUND:
                raise self._error()
        if not result:
            raise NotFound(what)
        return result

    def _find_trade(self, name: str, ticket: int, what: str) -> Any:
        """An open position or pending order. While the terminal is not connected to the trade server its
        list may be empty, which does not mean the position or order is gone."""
        try:
            return self._find(name, ticket=ticket, what=f"{what} {ticket}")[0]
        except NotFound:
            with self._lock:
                info = self.mt5.terminal_info()
            if info is None or not info.connected:
                raise TerminalError(NO_CONNECTION, "No connection to the trade server") from None
            raise

    # -- connection -------------------------------------------------------------------------

    def _initialize(self) -> bool:
        return bool(self.mt5.initialize(**({"path": self._path} if self._path else {})))

    def start(self) -> None:
        with self._lock:
            if not self._initialize():
                raise self._error()

    def reconnect_if_lost(self) -> bool:
        """Re-attach to the terminal if the link to it is broken; True when it was re-attached.

        Does nothing while the terminal answers, or when it fails for another reason (for example
        not logged in). Attempts are at least RECONNECT_INTERVAL_S apart, so a terminal that is down
        is not hammered; initialize() also starts the terminal again if it is not running.
        """
        with self._lock:
            if self.mt5.terminal_info() is not None:
                return False
            code, message = self.mt5.last_error()
            if int(code) not in LINK_ERRORS:
                return False
            now = self._clock()
            if now - self._reconnect_tried_at < RECONNECT_INTERVAL_S:
                return False
            self._reconnect_tried_at = now
            log.warning("link to the MT5 terminal lost (%s %s); reconnecting", code, message)
            self.mt5.shutdown()
            if not self._initialize():
                code, message = self.mt5.last_error()
                log.warning("could not reconnect to the MT5 terminal (%s %s); trying again", code, message)
                return False
            self.reconnects += 1
            log.warning("reconnected to the MT5 terminal")
            return True

    def stop(self) -> None:
        with self._lock:
            self.mt5.shutdown()

    def status(self) -> dict[str, Any]:
        with self._lock:
            info = self.mt5.terminal_info()
            account = self.mt5.account_info()
        return {
            "terminal": plain(info),
            "connected": bool(info and info.connected),
            "account": plain(account),
            "server_time_offset_s": self.server_offset_s(),
        }

    def server_offset_s(self) -> int | None:
        """Trade-server clock minus UTC, in seconds.

        MT5 stamps ticks, bars, deals and orders in the trade server's local time, written as
        if it were a Unix timestamp (MetaQuotes-Demo runs 2 hours ahead of UTC, for example).
        Measured from the newest Market Watch tick; while markets are closed and ticks are stale
        the last good value is kept. None until it has been measured once.
        """
        now = self._clock()
        if now - self._offset_checked_at < OFFSET_RECHECK_S and self._offset_s is not None:
            return self._offset_s
        with self._lock:
            symbols = self.mt5.symbols_get() or ()
            newest = 0
            for s in symbols:
                if getattr(s, "visible", False):
                    tick = self.mt5.symbol_info_tick(s.name)
                    if tick is not None and tick.time > newest:
                        newest = tick.time
        self._offset_checked_at = now
        if newest:
            diff = newest - now
            offset = round(diff / OFFSET_STEP_S) * OFFSET_STEP_S
            if abs(diff - offset) <= OFFSET_TOLERANCE_S:
                self._offset_s = int(offset)
        return self._offset_s

    def server_time_msc(self) -> int | None:
        """The trade server's clock now, in milliseconds as MT5 stamps deals; None while the offset is unknown."""
        offset = self.server_offset_s()
        return None if offset is None else int((self._clock() + offset) * 1000)

    def now(self) -> datetime:
        """The current time in UTC, from the same clock the server-time offset is measured with."""
        return datetime.fromtimestamp(self._clock(), timezone.utc)

    def to_server_time(self, value: datetime) -> datetime:
        """A UTC time on the trade server's clock, as MT5 history functions expect."""
        return value + timedelta(seconds=self.server_offset_s() or 0)

    _to_server_time = to_server_time

    @property
    def lock(self) -> threading.RLock:
        """Held around every call into the MetaTrader5 package; take it to make several calls at once."""
        return self._lock

    def login(self, login: int, password: str, server: str, timeout_ms: int = 60_000) -> dict[str, Any]:
        """Log the terminal into a trading account. The password is passed through, never stored."""
        with self._lock:
            ok = self.mt5.login(login, password=password, server=server, timeout=timeout_ms)
            if not ok:
                raise self._error()
            return plain(self.mt5.account_info())

    def account(self) -> dict[str, Any]:
        return plain(self._call("account_info"))

    # -- market data ------------------------------------------------------------------------

    def symbols(
        self, group: str | None = None, watched: bool = False, query: str | None = None, limit: int | None = None
    ) -> list[dict[str, Any]]:
        """All symbols (optionally an MT5 group filter), or with ``watched`` only Market Watch
        symbols, in Market Watch order, with their current quote fields.

        ``query`` searches name and description (case-insensitive) and orders exact, then
        prefix, then other name matches before description-only matches. Brokers can list
        tens of thousands of symbols, so phones should search here rather than download all.
        """
        result = self._call("symbols_get", group=group) if group else self._call("symbols_get")
        if query is not None:
            result = search_symbols(result, query)
        if limit is not None:
            result = result[:limit]
        if not watched:
            return [{f: getattr(s, f, None) for f in SYMBOL_LIST_FIELDS} for s in result]
        fields = SYMBOL_LIST_FIELDS + QUOTE_FIELDS
        return [{f: plain(getattr(s, f, None)) for f in fields} for s in result if getattr(s, "visible", False)]

    def symbol(self, name: str) -> dict[str, Any]:
        info = self._find("symbol_info", name, what=f"symbol {name}")
        data = plain(info)
        data["spec"] = {
            "name": info.name,
            "description": info.description,
            "digits": info.digits,
            "point": info.point,
            "tickSize": info.trade_tick_size,
            "tickValue": info.trade_tick_value,
            "contractSize": info.trade_contract_size,
            "calcMode": CALC_MODES.get(info.trade_calc_mode),
            "volumeMin": info.volume_min,
            "volumeMax": info.volume_max,
            "volumeStep": info.volume_step,
            "stopsLevel": info.trade_stops_level,
            "marginInitial": info.margin_initial,
            "currencyBase": info.currency_base,
            "currencyProfit": info.currency_profit,
            "currencyMargin": info.currency_margin,
        }
        return data

    def select_symbol(self, name: str, enable: bool) -> None:
        """Add a symbol to (or remove it from) the terminal's Market Watch."""
        with self._lock:
            if not self.mt5.symbol_select(name, enable):
                raise self._error()

    def tick(self, name: str) -> dict[str, Any]:
        return plain(self._find("symbol_info_tick", name, what=f"tick for {name}"))

    def ticks(self, names: list[str]) -> dict[str, dict[str, Any]]:
        """Latest tick per symbol; symbols without a tick are left out."""
        out: dict[str, dict[str, Any]] = {}
        with self._lock:
            for name in names:
                tick = self.mt5.symbol_info_tick(name)
                if tick is not None:
                    out[name] = plain(tick)
        return out

    def add_day_figures(self, ticks: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
        """The same ticks with today's high, low and change, which MT5 keeps with the symbol, not the tick."""
        out = {}
        with self._lock:
            for name, tick in ticks.items():
                info = self.mt5.symbol_info(name)
                out[name] = tick if info is None else {**tick, **{f: plain(getattr(info, f)) for f in DAY_FIELDS}}
        return out

    def rates(self, name: str, timeframe: str, count: int, start: int = 0) -> list[dict[str, Any]]:
        tf = getattr(self.mt5, f"TIMEFRAME_{timeframe}", None)
        if tf is None:
            raise ValueError(f"unknown timeframe {timeframe}")
        return plain(self._call("copy_rates_from_pos", name, tf, start, count))

    def market_book(self, name: str) -> dict[str, Any]:
        """Depth of market: ``{"available": bool, "levels": [...]}``.

        The first call subscribes the terminal to the symbol's depth (``market_book_add``, which
        is cheap to repeat); the levels can be empty until the first update arrives. When the
        broker publishes no depth for a symbol, ``market_book_add`` fails while ``last_error``
        still reports success: that is returned as ``available: False`` rather than an error.
        """
        self._find("symbol_info", name, what=f"symbol {name}")
        with self._lock:
            if not self.mt5.market_book_add(name):
                code, message = self.mt5.last_error()
                if int(code) == getattr(self.mt5, "RES_S_OK", 1):
                    return {"available": False, "levels": []}
                raise TerminalError(int(code), str(message))
            book = self.mt5.market_book_get(name)
        return {"available": True, "levels": plain(book) or []}

    def release_market_book(self, name: str) -> None:
        """Stop the terminal receiving depth for a symbol (it is harmless if it was not subscribed)."""
        with self._lock:
            self.mt5.market_book_release(name)

    # -- trading ----------------------------------------------------------------------------

    def positions(self, symbol: str | None = None) -> list[dict[str, Any]]:
        result = self._call("positions_get", symbol=symbol) if symbol else self._call("positions_get")
        return plain(result)

    def orders(self, symbol: str | None = None) -> list[dict[str, Any]]:
        result = self._call("orders_get", symbol=symbol) if symbol else self._call("orders_get")
        return plain(result)

    def _symbol_and_tick(self, name: str) -> tuple[Any, Any]:
        symbol = self._find("symbol_info", name, what=f"symbol {name}")
        tick = self._find("symbol_info_tick", name, what=f"tick for {name}")
        return symbol, tick

    # MetaTrader5 5.0.6231 accepts the trade request only as keyword arguments
    # (order_check(**request)); the positional form fails with "Unnamed arguments not allowed"
    # and request=... with retcode 10013 "Invalid request". Verified against a live terminal.

    def check(self, request: dict[str, Any]) -> dict[str, Any]:
        """Ask the terminal to validate a request (margin, stops, volume) without sending it."""
        result = self._call("order_check", **request)
        if result.retcode != 0:
            raise TradeRejected(result.retcode, result.comment, request, stage="check")
        return plain(result)

    def check_order(self, request: dict[str, Any]) -> dict[str, Any]:
        """``check`` for a new order, plus what the order itself needs.

        MT5's ``margin`` is that of the whole account after the order. ``margin_added`` is the part this
        order adds (nothing for a pending order, or for one that hedges an open position), and
        ``margin_order`` is what MT5 asks for the order on its own (None if it cannot say).
        """
        with self._lock:
            before = self._call("account_info").margin
            result = self.check(request)
            buy = trading.is_buy(self.mt5, request["type"])
            side = self.mt5.ORDER_TYPE_BUY if buy else self.mt5.ORDER_TYPE_SELL
            price = request.get("stoplimit") or request["price"]
            alone = self.mt5.order_calc_margin(side, request["symbol"], request["volume"], price)
        return {**result, "margin_added": round(result["margin"] - before, 2), "margin_order": alone}

    def send(self, request: dict[str, Any]) -> dict[str, Any]:
        """Check, then send. Only a success return code from the trade server counts as done."""
        with self._lock:
            self.check(request)
            try:
                result = self._call("order_send", **request)
            except TerminalError as exc:
                if exc.code in NOT_SENT_ERRORS:
                    raise
                raise TradeUnconfirmed(exc.code, exc.message) from exc
        if result.retcode in UNCONFIRMED_RETCODES:
            raise TradeUnconfirmed(result.retcode, result.comment)
        if not trading.is_success(self.mt5, result.retcode):
            raise TradeRejected(result.retcode, result.comment, request, stage="send")
        return plain(result)

    def order_request(self, **order: Any) -> dict[str, Any]:
        symbol, tick = self._symbol_and_tick(order.pop("symbol"))
        order.setdefault("deviation", self._deviation)
        return trading.build_order(self.mt5, symbol, tick, **order)

    def _position(self, ticket: int) -> Any:
        return self._find_trade("positions_get", ticket, "position")

    def _pending(self, ticket: int) -> Any:
        return self._find_trade("orders_get", ticket, "order")

    def close_request(self, ticket: int, volume: float | None = None, deviation: int | None = None) -> dict[str, Any]:
        position = self._position(ticket)
        symbol, tick = self._symbol_and_tick(position.symbol)
        return trading.build_close(
            self.mt5, symbol, tick, position, volume=volume, deviation=self._deviation if deviation is None else deviation
        )

    def close_by_request(self, ticket: int, opposite: int) -> dict[str, Any]:
        return trading.build_close_by(self.mt5, self._position(ticket), self._position(opposite))

    def position_stops_request(self, ticket: int, sl: float, tp: float) -> dict[str, Any]:
        return trading.build_position_stops(self.mt5, self._position(ticket), sl=sl, tp=tp)

    def modify_order_request(
        self, ticket: int, price: float, sl: float, tp: float, stoplimit: float | None = None,
        expiration: trading.Expiration | None = None, expiration_time: int | None = None,
    ) -> dict[str, Any]:
        order = self._pending(ticket)
        expires = None
        if expiration is not None:
            symbol = self._find("symbol_info", order.symbol, what=f"symbol {order.symbol}")
            expires = trading.expiration_fields(self.mt5, symbol, expiration, expiration_time)
        return trading.build_modify_order(
            self.mt5, order, price=price, sl=sl, tp=tp, stoplimit=stoplimit, expires=expires
        )

    def cancel_order_request(self, ticket: int) -> dict[str, Any]:
        return trading.build_cancel_order(self.mt5, self._pending(ticket))

    # -- history ----------------------------------------------------------------------------

    # History ranges arrive in UTC and are shifted onto the trade server's clock, which is how
    # MT5 stores deal and order times. Without this, the newest deals (up to the server's UTC
    # offset) fall outside a range that ends "now". Found by the live round-trip test.

    def history_deals(self, date_from: datetime, date_to: datetime) -> list[dict[str, Any]]:
        return plain(self._call("history_deals_get", self._to_server_time(date_from), self._to_server_time(date_to)))

    def history_orders(self, date_from: datetime, date_to: datetime) -> list[dict[str, Any]]:
        return plain(self._call("history_orders_get", self._to_server_time(date_from), self._to_server_time(date_to)))
