"""Builds MT5 trade requests from the app's order model.

Pure functions: they take the MetaTrader5 module (for its constants), the symbol's
properties and the current tick, and return the dict passed to ``order_check`` /
``order_send``. Nothing here talks to a terminal.
"""

from __future__ import annotations

from typing import Any, Literal

OrderType = Literal[
    "buy",
    "sell",
    "buy_limit",
    "sell_limit",
    "buy_stop",
    "sell_stop",
    "buy_stop_limit",
    "sell_stop_limit",
]

Expiration = Literal["gtc", "day", "specified", "specified_day"]
"""How long a pending order stays. ``day``: to the end of the trading day; ``specified``: to a time;
``specified_day``: to 00:00 of a day."""

MARKET_TYPES = ("buy", "sell")
STOP_LIMIT_TYPES = ("buy_stop_limit", "sell_stop_limit")

# Bits of SymbolInfo.filling_mode (SYMBOL_FILLING_FOK / SYMBOL_FILLING_IOC in MQL5).
_SYMBOL_FILLING_FOK = 1
_SYMBOL_FILLING_IOC = 2


class InvalidOrder(ValueError):
    """The request is malformed before it ever reaches the trade server."""


def mt5_order_type(mt5: Any, order_type: OrderType) -> int:
    return getattr(mt5, f"ORDER_TYPE_{order_type.upper()}")


def order_type_name(mt5: Any, value: int) -> str:
    for name in (
        "buy", "sell", "buy_limit", "sell_limit", "buy_stop", "sell_stop", "buy_stop_limit", "sell_stop_limit",
    ):
        if getattr(mt5, f"ORDER_TYPE_{name.upper()}") == value:
            return name
    return str(value)


def is_buy(mt5: Any, order_type: int) -> bool:
    return order_type in (mt5.ORDER_TYPE_BUY, mt5.ORDER_TYPE_BUY_LIMIT, mt5.ORDER_TYPE_BUY_STOP, mt5.ORDER_TYPE_BUY_STOP_LIMIT)


def pick_filling(mt5: Any, symbol: Any) -> int:
    """Choose a filling policy the symbol allows: FOK, then IOC, else RETURN."""
    mode = int(getattr(symbol, "filling_mode", 0))
    if mode & _SYMBOL_FILLING_FOK:
        return mt5.ORDER_FILLING_FOK
    if mode & _SYMBOL_FILLING_IOC:
        return mt5.ORDER_FILLING_IOC
    return mt5.ORDER_FILLING_RETURN


def expiration_fields(mt5: Any, symbol: Any, expiration: Expiration, until: int | None) -> dict[str, Any]:
    """``type_time`` and ``expiration`` of a pending order. ``until`` is in seconds on the trade server's clock."""
    bit = ("gtc", "day", "specified", "specified_day").index(expiration)
    # SYMBOL_EXPIRATION_MODE has one bit per kind. A symbol that does not say is left to the trade server.
    if not int(getattr(symbol, "expiration_mode", 15)) & (1 << bit):
        raise InvalidOrder(f"{symbol.name} does not allow this expiration")
    fields: dict[str, Any] = {"type_time": getattr(mt5, f"ORDER_TIME_{expiration.upper()}")}
    if expiration in ("specified", "specified_day"):
        if until is None or until <= 0:
            raise InvalidOrder("this expiration needs a time")
        fields["expiration"] = int(until)
    return fields


def build_order(
    mt5: Any,
    symbol: Any,
    tick: Any,
    *,
    order_type: OrderType,
    volume: float,
    price: float | None = None,
    stoplimit: float | None = None,
    sl: float = 0.0,
    tp: float = 0.0,
    deviation: int = 20,
    comment: str = "",
    expiration: Expiration = "gtc",
    expiration_time: int | None = None,
) -> dict[str, Any]:
    """Request for a new market or pending order."""
    if volume <= 0:
        raise InvalidOrder("volume must be positive")
    request: dict[str, Any] = {
        "symbol": symbol.name,
        "volume": float(volume),
        "type": mt5_order_type(mt5, order_type),
        "sl": float(sl or 0.0),
        "tp": float(tp or 0.0),
        "type_filling": pick_filling(mt5, symbol),
        "comment": comment[:31],
    }
    if order_type in MARKET_TYPES:
        request["action"] = mt5.TRADE_ACTION_DEAL
        # Buys fill at the ask, sells at the bid. With market execution the server ignores the price.
        request["price"] = float(tick.ask if order_type == "buy" else tick.bid)
        request["deviation"] = int(deviation)
        return request

    if price is None or price <= 0:
        raise InvalidOrder("pending orders need a price")
    request["action"] = mt5.TRADE_ACTION_PENDING
    request["price"] = float(price)
    request.update(expiration_fields(mt5, symbol, expiration, expiration_time))
    if order_type in STOP_LIMIT_TYPES:
        if stoplimit is None or stoplimit <= 0:
            raise InvalidOrder("stop-limit orders need a stoplimit price")
        request["stoplimit"] = float(stoplimit)
    return request


def build_close(
    mt5: Any,
    symbol: Any,
    tick: Any,
    position: Any,
    *,
    volume: float | None = None,
    deviation: int = 20,
) -> dict[str, Any]:
    """Request closing a position in full or, with ``volume``, in part."""
    close_volume = float(position.volume if volume is None else volume)
    if close_volume <= 0:
        raise InvalidOrder("volume must be positive")
    if close_volume > position.volume + 1e-9:
        raise InvalidOrder("cannot close more than the position's volume")
    is_buy = position.type == mt5.POSITION_TYPE_BUY
    return {
        "action": mt5.TRADE_ACTION_DEAL,
        "symbol": position.symbol,
        "position": int(position.ticket),
        "volume": close_volume,
        # Closing a buy sells at the bid; closing a sell buys at the ask.
        "type": mt5.ORDER_TYPE_SELL if is_buy else mt5.ORDER_TYPE_BUY,
        "price": float(tick.bid if is_buy else tick.ask),
        "deviation": int(deviation),
        "type_filling": pick_filling(mt5, symbol),
    }


def build_close_by(mt5: Any, position: Any, opposite: Any) -> dict[str, Any]:
    """Request closing a position by an opposite one in the same symbol. The smaller volume of the two is
    closed on both sides; what is left of the larger stays open."""
    if position.ticket == opposite.ticket or position.symbol != opposite.symbol:
        raise InvalidOrder("close by needs another position in the same symbol")
    if position.type == opposite.type:
        raise InvalidOrder("close by needs a position in the opposite direction")
    return {
        "action": mt5.TRADE_ACTION_CLOSE_BY,
        "symbol": position.symbol,
        "position": int(position.ticket),
        "position_by": int(opposite.ticket),
    }


def build_position_stops(mt5: Any, position: Any, *, sl: float, tp: float) -> dict[str, Any]:
    """Request setting a position's stop loss and take profit (0 removes a level)."""
    return {
        "action": mt5.TRADE_ACTION_SLTP,
        "symbol": position.symbol,
        "position": int(position.ticket),
        "sl": float(sl or 0.0),
        "tp": float(tp or 0.0),
    }


def build_modify_order(
    mt5: Any,
    order: Any,
    *,
    price: float,
    sl: float,
    tp: float,
    stoplimit: float | None = None,
    expires: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Request changing a pending order's price and stops. It keeps its expiration unless ``expires``
    (from ``expiration_fields``) gives another."""
    if price <= 0:
        raise InvalidOrder("price must be positive")
    request: dict[str, Any] = {
        "action": mt5.TRADE_ACTION_MODIFY,
        "order": int(order.ticket),
        "symbol": order.symbol,
        "price": float(price),
        "sl": float(sl or 0.0),
        "tp": float(tp or 0.0),
        **(expires or {"type_time": order.type_time, "expiration": order.time_expiration}),
    }
    if stoplimit:
        request["stoplimit"] = float(stoplimit)
    return request


def build_cancel_order(mt5: Any, order: Any) -> dict[str, Any]:
    return {"action": mt5.TRADE_ACTION_REMOVE, "order": int(order.ticket)}


def is_success(mt5: Any, retcode: int) -> bool:
    return retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_DONE_PARTIAL, mt5.TRADE_RETCODE_PLACED)
