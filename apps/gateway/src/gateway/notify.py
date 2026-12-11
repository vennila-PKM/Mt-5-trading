"""Price alerts and trade notifications.

The MetaTrader5 package has no push API and does not expose the terminal's own alerts or
MetaQuotes ID notifications, so the gateway provides its own: it checks price alerts against
live ticks and turns new deals and pending-order changes into notifications. Everything is kept
per trading account (login) in one JSON file, so it survives a gateway restart.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from collections.abc import Callable
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

from . import trading
from .terminal import Terminal, TerminalError

log = logging.getLogger(__name__)

MAX_NOTIFICATIONS = 500
"""Per account; the oldest are dropped first."""

DEAL_WINDOW = timedelta(days=2)
"""How far back new deals are looked for. Deals are only ever reported once."""

Field = Literal["bid", "ask"]
Condition = Literal["above", "below"]

# MT5 enum values (stable across terminal builds; named here because the fake terminal in the
# tests does not define every constant).
DEAL_TYPE_BUY, DEAL_TYPE_SELL, DEAL_TYPE_BALANCE, DEAL_TYPE_CREDIT = 0, 1, 2, 3
DEAL_TYPE_BONUS = 6
DEAL_ENTRY_IN, DEAL_ENTRY_OUT, DEAL_ENTRY_INOUT, DEAL_ENTRY_OUT_BY = 0, 1, 2, 3
DEAL_REASON_SL, DEAL_REASON_TP, DEAL_REASON_SO = 4, 5, 6
ORDER_STATE_CANCELED, ORDER_STATE_REJECTED, ORDER_STATE_EXPIRED = 2, 5, 6

REMOVED_ORDER_TITLES = {
    ORDER_STATE_CANCELED: "Order cancelled",
    ORDER_STATE_REJECTED: "Order rejected",
    ORDER_STATE_EXPIRED: "Order expired",
}


def now_ms() -> int:
    return int(time.time() * 1000)


class Store:
    """Alerts and notifications, persisted to a JSON file (or kept in memory when path is None)."""

    def __init__(self, path: Path | None):
        self._path = path
        self._lock = threading.RLock()
        self._data: dict[str, Any] = {"next_id": 1, "alerts": [], "notifications": []}
        if path is not None and path.is_file():
            try:
                loaded = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(loaded, dict):
                    self._data.update(loaded)
            except (OSError, ValueError):
                log.exception("could not read %s; starting with no alerts or notifications", path)

    def _save(self) -> None:
        if self._path is None:
            return
        self._path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self._path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._data, indent=1), encoding="utf-8")
        os.replace(tmp, self._path)

    def _next_id(self) -> int:
        value = int(self._data["next_id"])
        self._data["next_id"] = value + 1
        return value

    # -- alerts -----------------------------------------------------------------------------

    def alerts(self, login: int) -> list[dict[str, Any]]:
        with self._lock:
            return [dict(a) for a in self._data["alerts"] if a["login"] == login]

    def add_alert(self, login: int, symbol: str, field: Field, condition: Condition, price: float, comment: str) -> dict[str, Any]:
        with self._lock:
            alert = {
                "id": self._next_id(),
                "login": login,
                "symbol": symbol,
                "field": field,
                "condition": condition,
                "price": price,
                "comment": comment,
                "enabled": True,
                "created": now_ms(),
                "triggered": None,
            }
            self._data["alerts"].append(alert)
            self._save()
            return dict(alert)

    def _alert(self, login: int, alert_id: int) -> dict[str, Any] | None:
        return next((a for a in self._data["alerts"] if a["id"] == alert_id and a["login"] == login), None)

    def update_alert(self, login: int, alert_id: int, **changes: Any) -> dict[str, Any] | None:
        with self._lock:
            alert = self._alert(login, alert_id)
            if alert is None:
                return None
            alert.update({k: v for k, v in changes.items() if v is not None})
            if changes.get("enabled"):
                alert["triggered"] = None
            self._save()
            return dict(alert)

    def delete_alert(self, login: int, alert_id: int) -> bool:
        with self._lock:
            alert = self._alert(login, alert_id)
            if alert is None:
                return False
            self._data["alerts"].remove(alert)
            self._save()
            return True

    def mark_triggered(self, alert_id: int) -> None:
        with self._lock:
            for a in self._data["alerts"]:
                if a["id"] == alert_id:
                    a["enabled"] = False
                    a["triggered"] = now_ms()
            self._save()

    # -- notifications ----------------------------------------------------------------------

    def add_notification(self, login: int, kind: str, title: str, body: str, **extra: Any) -> dict[str, Any]:
        with self._lock:
            item = {"id": self._next_id(), "login": login, "time": now_ms(), "kind": kind, "title": title,
                    "body": body, "read": False, **extra}
            items = self._data["notifications"]
            items.append(item)
            mine = [n for n in items if n["login"] == login]
            if len(mine) > MAX_NOTIFICATIONS:
                drop = {n["id"] for n in mine[: len(mine) - MAX_NOTIFICATIONS]}
                self._data["notifications"] = [n for n in items if n["id"] not in drop]
            self._save()
            return dict(item)

    def notifications(self, login: int, limit: int) -> list[dict[str, Any]]:
        """Newest first."""
        with self._lock:
            mine = [dict(n) for n in self._data["notifications"] if n["login"] == login]
        return list(reversed(mine))[:limit]

    def unread(self, login: int) -> int:
        with self._lock:
            return sum(1 for n in self._data["notifications"] if n["login"] == login and not n["read"])

    def mark_read(self, login: int, ids: list[int] | None) -> None:
        with self._lock:
            for n in self._data["notifications"]:
                if n["login"] == login and (ids is None or n["id"] in ids):
                    n["read"] = True
            self._save()

    def clear(self, login: int) -> None:
        with self._lock:
            self._data["notifications"] = [n for n in self._data["notifications"] if n["login"] != login]
            self._save()


def _fmt(value: float, digits: int) -> str:
    return f"{value:.{digits}f}"


def _volume(value: float) -> str:
    return f"{value:.2f}".rstrip("0").rstrip(".")


class Monitor:
    """Checks alerts and trade activity on each ``check()``; new notifications go to the store
    and to every listener (the app's live streams)."""

    def __init__(self, terminal: Terminal, store: Store):
        self.terminal = terminal
        self.store = store
        self._listeners: list[Callable[[dict[str, Any]], None]] = []
        self._login: int | None = None
        self._seen_deals: set[int] = set()
        self._orders: dict[int, Any] = {}
        self._digits: dict[str, int] = {}

    def listen(self, callback: Callable[[dict[str, Any]], None]) -> Callable[[], None]:
        self._listeners.append(callback)
        return lambda: self._listeners.remove(callback)

    def _emit(self, kind: str, title: str, body: str, **extra: Any) -> None:
        assert self._login is not None
        item = self.store.add_notification(self._login, kind, title, body, **extra)
        for callback in list(self._listeners):
            try:
                callback(item)
            except Exception:  # a closed stream must not stop the others
                log.exception("notification listener failed")

    def digits(self, symbol: str) -> int:
        if symbol not in self._digits:
            info = self.terminal.mt5.symbol_info(symbol)
            self._digits[symbol] = int(info.digits) if info is not None else 5
        return self._digits[symbol]

    def current_login(self) -> int:
        return int(self.terminal.account()["login"])

    def check(self) -> None:
        """One pass. The first pass for an account only records what exists, so history is not replayed."""
        with self.terminal.lock:
            self._check()

    def _check(self) -> None:
        account = self.terminal.mt5.account_info()
        if account is None:
            return
        login, currency = int(account.login), str(account.currency)
        deals = self._recent_deals()
        raw_orders = self.terminal.mt5.orders_get()
        if deals is None or raw_orders is None:
            # The terminal did not answer (e.g. reconnecting). Comparing an empty answer with the last
            # one would replay old deals and orders later, so leave trade events for the next pass.
            if login == self._login:
                self._check_alerts(login)
            return
        orders = {int(o.ticket): o for o in raw_orders}
        if login != self._login:
            self._login = login
            self._seen_deals = {int(d.ticket) for d in deals}
            self._orders = orders
            self._digits.clear()
        else:
            for deal in deals:
                if int(deal.ticket) not in self._seen_deals:
                    self._deal_event(deal, currency)
            self._seen_deals = {int(d.ticket) for d in deals}
            for ticket, order in orders.items():
                if ticket not in self._orders:
                    self._order_placed(order)
            for ticket, order in self._orders.items():
                if ticket not in orders:
                    self._order_removed(order)
            self._orders = orders
        self._check_alerts(login)

    # -- trade events -----------------------------------------------------------------------

    def _recent_deals(self) -> list[Any] | None:
        """Deals of the last two days, or None when the terminal could not say."""
        now = datetime.now(timezone.utc)
        try:
            deals = self.terminal.mt5.history_deals_get(
                self.terminal.to_server_time(now - DEAL_WINDOW), self.terminal.to_server_time(now + timedelta(days=1))
            )
        except TerminalError:  # the server-time lookup can fail while the terminal reconnects
            return None
        return None if deals is None else list(deals)

    def _deal_event(self, deal: Any, currency: str) -> None:
        kind_extra = {"ticket": int(deal.ticket)}
        if deal.type in (DEAL_TYPE_BALANCE, DEAL_TYPE_CREDIT, DEAL_TYPE_BONUS):
            if deal.type == DEAL_TYPE_BALANCE:
                title = "Deposit" if deal.profit >= 0 else "Withdrawal"
            else:
                title = "Credit" if deal.type == DEAL_TYPE_CREDIT else "Bonus"
            self._emit("balance", title, f"{deal.profit:+.2f} {currency}", **kind_extra)
            return
        if deal.type not in (DEAL_TYPE_BUY, DEAL_TYPE_SELL):
            return  # commissions, charges and other account operations
        side = "Buy" if deal.type == DEAL_TYPE_BUY else "Sell"
        what = f"{side} {_volume(deal.volume)} {deal.symbol} at {_fmt(deal.price, self.digits(deal.symbol))}"
        extra = {**kind_extra, "symbol": deal.symbol, "position": int(deal.position_id)}
        if deal.entry == DEAL_ENTRY_IN:
            self._emit("deal", "Position opened", what, **extra)
            return
        result = deal.profit + deal.swap + deal.commission + getattr(deal, "fee", 0.0)
        if deal.reason == DEAL_REASON_SL:
            title = "Stop loss hit"
        elif deal.reason == DEAL_REASON_TP:
            title = "Take profit hit"
        elif deal.reason == DEAL_REASON_SO:
            title = "Stop out"
        elif deal.entry == DEAL_ENTRY_INOUT:
            title = "Position reversed"
        elif deal.entry == DEAL_ENTRY_OUT_BY:
            title = "Position closed by opposite"
        elif self.terminal.mt5.positions_get(ticket=int(deal.position_id)):
            title = "Position partly closed"
        else:
            title = "Position closed"
        self._emit("deal", title, f"{what} · result {result:+.2f} {currency}", **extra)

    def _order_text(self, order: Any) -> str:
        name = trading.order_type_name(self.terminal.mt5, int(order.type)).replace("_", " ").capitalize()
        return f"{name} {_volume(order.volume_current)} {order.symbol} at {_fmt(order.price_open, self.digits(order.symbol))}"

    def _order_placed(self, order: Any) -> None:
        self._emit("order", "Order placed", self._order_text(order), ticket=int(order.ticket), symbol=order.symbol)

    def _order_removed(self, order: Any) -> None:
        history = self.terminal.mt5.history_orders_get(ticket=int(order.ticket)) or ()
        state = int(history[0].state) if history else None
        title = REMOVED_ORDER_TITLES.get(state) if state is not None else None
        if title is None:
            return  # filled: the deal reports it
        self._emit("order", title, self._order_text(order), ticket=int(order.ticket), symbol=order.symbol)

    # -- price alerts -----------------------------------------------------------------------

    def _check_alerts(self, login: int) -> None:
        alerts = [a for a in self.store.alerts(login) if a["enabled"]]
        if not alerts:
            return
        ticks = self.terminal.ticks(sorted({a["symbol"] for a in alerts}))
        for alert in alerts:
            tick = ticks.get(alert["symbol"])
            value = float(tick.get(alert["field"], 0.0)) if tick else 0.0
            if value <= 0:
                continue
            hit = value >= alert["price"] if alert["condition"] == "above" else value <= alert["price"]
            if not hit:
                continue
            self.store.mark_triggered(alert["id"])
            digits = self.digits(alert["symbol"])
            sign = "≥" if alert["condition"] == "above" else "≤"
            body = f"{alert['field'].capitalize()} {_fmt(value, digits)} {sign} {_fmt(alert['price'], digits)}"
            if alert["comment"]:
                body += f" · {alert['comment']}"
            self._emit("price_alert", f"Price alert: {alert['symbol']}", body, symbol=alert["symbol"], alert=alert["id"])
