"""Test stand-in for the MetaTrader5 module.

Constant values are copied from MetaTrader5 5.0.6231. The fake records every request it
receives so tests can assert exactly what the gateway would send to a trade server, and
lets each test choose the return code. It is used only by the unit tests.
"""

from __future__ import annotations

from collections import namedtuple
from typing import Any

import numpy as np

TRADE_ACTION_DEAL = 1
TRADE_ACTION_PENDING = 5
TRADE_ACTION_SLTP = 6
TRADE_ACTION_MODIFY = 7
TRADE_ACTION_REMOVE = 8
TRADE_ACTION_CLOSE_BY = 10
ORDER_TYPE_BUY = 0
ORDER_TYPE_SELL = 1
ORDER_TYPE_BUY_LIMIT = 2
ORDER_TYPE_SELL_LIMIT = 3
ORDER_TYPE_BUY_STOP = 4
ORDER_TYPE_SELL_STOP = 5
ORDER_TYPE_BUY_STOP_LIMIT = 6
ORDER_TYPE_SELL_STOP_LIMIT = 7
ORDER_FILLING_FOK = 0
ORDER_FILLING_IOC = 1
ORDER_FILLING_RETURN = 2
ORDER_TIME_GTC = 0
ORDER_TIME_DAY = 1
ORDER_TIME_SPECIFIED = 2
ORDER_TIME_SPECIFIED_DAY = 3
POSITION_TYPE_BUY = 0
POSITION_TYPE_SELL = 1
TRADE_RETCODE_PLACED = 10008
TRADE_RETCODE_DONE = 10009
TRADE_RETCODE_DONE_PARTIAL = 10010
TRADE_RETCODE_NO_MONEY = 10019
TRADE_RETCODE_INVALID_STOPS = 10016
RES_S_OK = 1
RES_E_AUTH_FAILED = -6
RES_E_NOT_FOUND = -4
TIMEFRAME_M1 = 1
TIMEFRAME_H1 = 16385
TIMEFRAME_D1 = 16408

SymbolInfo = namedtuple(
    "SymbolInfo",
    "name description path digits point visible select filling_mode trade_tick_size trade_tick_value "
    "trade_contract_size trade_calc_mode volume_min volume_max volume_step trade_stops_level margin_initial "
    "currency_base currency_profit currency_margin bid ask bidhigh bidlow price_change spread time trade_mode expiration_mode",
    defaults=(15,),
)
Tick = namedtuple("Tick", "time bid ask last volume time_msc flags volume_real")
Position = namedtuple("Position", "ticket type symbol volume price_open sl tp profit magic", defaults=(0,))
Order = namedtuple("Order", "ticket type symbol volume_current price_open sl tp type_time time_expiration magic", defaults=(0,))
CheckResult = namedtuple("CheckResult", "retcode balance equity profit margin margin_free margin_level comment request")
SendResult = namedtuple("SendResult", "retcode deal order volume price bid ask comment request_id retcode_external request")
Account = namedtuple("Account", "login trade_mode leverage balance equity margin margin_free margin_level currency server")
TerminalInfo = namedtuple("TerminalInfo", "connected trade_allowed name")
BookInfo = namedtuple("BookInfo", "type price volume volume_dbl")
Deal = namedtuple(
    "Deal", "ticket order time type entry reason position_id volume price profit swap commission fee symbol comment magic",
    defaults=(0,),
)
HistoryOrder = namedtuple("HistoryOrder", "ticket state type symbol volume_initial price_open magic", defaults=(0,))

EURUSD = SymbolInfo(
    "EURUSD", "Euro vs US Dollar", "Forex\\EURUSD", 5, 0.00001, True, True, 1, 0.00001, 1.0,
    100000.0, 0, 0.01, 100.0, 0.01, 10, 0.0, "EUR", "USD", "EUR",
    1.08450, 1.08462, 1.0890, 1.0811, 0.27, 12, 1_700_000_000, 4,
)
GBPUSD = EURUSD._replace(name="GBPUSD", description="Pound vs US Dollar", visible=False, select=False)


class FakeMT5:
    def __init__(self) -> None:
        for name, value in globals().items():
            if name.isupper():
                setattr(self, name, value)
        self.symbols_by_name = {"EURUSD": EURUSD, "GBPUSD": GBPUSD}
        self.tick_by_name = {"EURUSD": Tick(1_700_000_000, 1.08450, 1.08462, 0.0, 0, 1_700_000_000_123, 6, 0.0)}
        self.position_list: list[Position] = []
        self.order_list: list[Order] = []
        self.account = Account(12345, 0, 100, 10_000.0, 10_000.0, 0.0, 10_000.0, 0.0, "USD", "Demo-Server")
        self.connected = True
        self.error = (1, "Success")
        self.check_retcode = 0
        self.send_retcode = TRADE_RETCODE_DONE
        self.valid_login = (12345, "secret", "Demo-Server")
        self.checked: list[dict[str, Any]] = []
        self.sent: list[dict[str, Any]] = []
        self.margin_calls: list[tuple[int, str, float, float]] = []
        self.calc_margin: float | None = 108.46
        self.history_calls: list[tuple[Any, Any]] = []
        self.initialized_with: dict[str, Any] | None = None
        # EURUSD publishes depth (two asks, two bids); other symbols do not.
        self.book_by_name: dict[str, tuple[BookInfo, ...]] = {
            "EURUSD": (
                BookInfo(1, 1.08530, 300000, 300000.0),
                BookInfo(1, 1.08525, 100000, 100000.0),
                BookInfo(2, 1.08520, 200000, 200000.0),
                BookInfo(2, 1.08515, 500000, 500000.0),
            )
        }
        self.book_subscribed: set[str] = set()
        self.deal_list: list[Deal] = []
        self.history_order_list: list[HistoryOrder] = []
        # Link between the gateway process and the terminal (see lose_link).
        self.link_lost = False
        self.relink_ok = True
        self.lose_link_on_send = False
        self.initialize_calls = 0
        self.shutdown_calls = 0
        self.send_attempts = 0

    def fail(self, code: int, message: str) -> None:
        self.error = (code, message)

    def lose_link(self, code: int = -10001, message: str = "IPC send failed") -> None:
        """Like the real package after the terminal restarts: calls fail until initialize() again."""
        self.link_lost = True
        self.fail(code, message)

    # -- MetaTrader5 API subset -------------------------------------------------------------

    def initialize(self, **kwargs: Any) -> bool:
        self.initialized_with = kwargs
        self.initialize_calls += 1
        if self.link_lost:
            if not self.relink_ok:
                self.fail(-10003, "IPC initialize failed")
                return False
            self.link_lost = False
            self.error = (RES_S_OK, "Success")
        return self.connected

    def shutdown(self) -> None:
        self.shutdown_calls += 1

    def last_error(self) -> tuple[int, str]:
        return self.error

    def login(self, login: int, password: str, server: str, timeout: int) -> bool:
        if (login, password, server) != self.valid_login:
            self.fail(RES_E_AUTH_FAILED, "Authorization failed")
            return False
        return True

    def terminal_info(self) -> TerminalInfo | None:
        if self.link_lost:
            return None
        return TerminalInfo(self.connected, True, "MetaTrader 5")

    def account_info(self) -> Account | None:
        if self.link_lost:
            return None
        return self.account if self.connected else None

    def symbols_get(self, group: str | None = None) -> tuple[SymbolInfo, ...]:
        return tuple(self.symbols_by_name.values())

    def symbol_info(self, name: str) -> SymbolInfo | None:
        return self.symbols_by_name.get(name)

    def symbol_info_tick(self, name: str) -> Tick | None:
        return self.tick_by_name.get(name)

    def symbol_select(self, name: str, enable: bool) -> bool:
        return name in self.symbols_by_name

    def copy_rates_from_pos(self, name: str, timeframe: int, start: int, count: int) -> np.ndarray | None:
        if name not in self.symbols_by_name:
            self.fail(RES_E_NOT_FOUND, "Terminal: Not found")
            return None
        dtype = [("time", "<i8"), ("open", "<f8"), ("high", "<f8"), ("low", "<f8"), ("close", "<f8"),
                 ("tick_volume", "<u8"), ("spread", "<i4"), ("real_volume", "<u8")]
        rows = [(1_700_000_000 + i * 3600, 1.08, 1.09, 1.07, 1.085, 100 + i, 12, 0) for i in range(count)]
        return np.array(rows, dtype=dtype)

    def market_book_add(self, name: str) -> bool:
        if name not in self.book_by_name:
            # What the real package does for a symbol without depth: fail, yet report success.
            self.fail(RES_S_OK, "Success")
            return False
        self.book_subscribed.add(name)
        return True

    def market_book_get(self, name: str) -> tuple[BookInfo, ...] | None:
        if name not in self.book_subscribed:
            return None
        return self.book_by_name[name]

    def market_book_release(self, name: str) -> bool:
        if name not in self.book_subscribed:
            return False
        self.book_subscribed.discard(name)
        return True

    def positions_get(self, symbol: str | None = None, ticket: int | None = None) -> tuple[Position, ...]:
        items = self.position_list
        if ticket is not None:
            items = [p for p in items if p.ticket == ticket]
        if symbol is not None:
            items = [p for p in items if p.symbol == symbol]
        return tuple(items)

    def orders_get(self, symbol: str | None = None, ticket: int | None = None) -> tuple[Order, ...]:
        items = self.order_list
        if ticket is not None:
            items = [o for o in items if o.ticket == ticket]
        return tuple(items)

    def order_check(self, *args: Any, **request: Any) -> CheckResult | None:
        # Like MetaTrader5 5.0.6231: the request must arrive as keyword arguments.
        if args:
            self.fail(-2, "Unnamed arguments not allowed")
            return None
        self.checked.append(request)
        comment = "Done" if self.check_retcode == 0 else "No money"
        return CheckResult(self.check_retcode, 10_000.0, 10_000.0, 0.0, 1085.0, 8915.0, 921.6, comment, request)

    def order_calc_margin(self, action: int, symbol: str, volume: float, price: float) -> float | None:
        self.margin_calls.append((action, symbol, volume, price))
        return self.calc_margin

    def order_send(self, *args: Any, **request: Any) -> SendResult | None:
        if args:
            self.fail(-2, "Unnamed arguments not allowed")
            return None
        self.send_attempts += 1
        if self.lose_link_on_send:
            self.lose_link(-10002, "IPC recv failed")
            return None
        self.sent.append(request)
        comment = "Request executed" if self.send_retcode == TRADE_RETCODE_DONE else "Invalid stops"
        return SendResult(self.send_retcode, 555, 777, request.get("volume", 0.0), request.get("price", 0.0),
                          1.0845, 1.08462, comment, 1, 0, request)

    def history_deals_get(self, date_from: Any, date_to: Any) -> tuple[Deal, ...]:
        self.history_calls.append((date_from, date_to))
        return tuple(self.deal_list)

    def history_orders_get(self, date_from: Any = None, date_to: Any = None, *, ticket: int | None = None) -> tuple[HistoryOrder, ...]:
        if ticket is not None:
            return tuple(o for o in self.history_order_list if o.ticket == ticket)
        self.history_calls.append((date_from, date_to))
        return ()
