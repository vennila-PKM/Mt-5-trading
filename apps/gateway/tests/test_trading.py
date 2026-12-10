import pytest

from gateway import trading
from gateway.trading import InvalidOrder

from .fake_mt5 import EURUSD, FakeMT5, Order, Position, Tick

mt5 = FakeMT5()
TICK = Tick(0, 1.08450, 1.08462, 0.0, 0, 0, 0, 0.0)


def test_market_buy_fills_at_ask_and_sell_at_bid():
    buy = trading.build_order(mt5, EURUSD, TICK, order_type="buy", volume=0.1, sl=1.08, tp=1.09)
    assert buy["action"] == mt5.TRADE_ACTION_DEAL
    assert buy["type"] == mt5.ORDER_TYPE_BUY
    assert buy["price"] == 1.08462
    assert (buy["sl"], buy["tp"], buy["volume"]) == (1.08, 1.09, 0.1)
    assert buy["deviation"] == 20
    sell = trading.build_order(mt5, EURUSD, TICK, order_type="sell", volume=0.1)
    assert sell["price"] == 1.08450
    assert sell["type"] == mt5.ORDER_TYPE_SELL


def test_pending_orders_need_a_price():
    with pytest.raises(InvalidOrder):
        trading.build_order(mt5, EURUSD, TICK, order_type="buy_limit", volume=0.1)
    req = trading.build_order(mt5, EURUSD, TICK, order_type="buy_limit", volume=0.1, price=1.08)
    assert req["action"] == mt5.TRADE_ACTION_PENDING
    assert req["type"] == mt5.ORDER_TYPE_BUY_LIMIT
    assert req["price"] == 1.08
    assert req["type_time"] == mt5.ORDER_TIME_GTC
    assert "deviation" not in req


def test_stop_limit_needs_stoplimit_price():
    with pytest.raises(InvalidOrder):
        trading.build_order(mt5, EURUSD, TICK, order_type="sell_stop_limit", volume=0.1, price=1.08)
    req = trading.build_order(mt5, EURUSD, TICK, order_type="sell_stop_limit", volume=0.1, price=1.08, stoplimit=1.081)
    assert req["type"] == mt5.ORDER_TYPE_SELL_STOP_LIMIT
    assert req["stoplimit"] == 1.081


def test_rejects_non_positive_volume():
    with pytest.raises(InvalidOrder):
        trading.build_order(mt5, EURUSD, TICK, order_type="buy", volume=0)


@pytest.mark.parametrize(
    ("filling_mode", "expected"),
    [(1, "ORDER_FILLING_FOK"), (3, "ORDER_FILLING_FOK"), (2, "ORDER_FILLING_IOC"), (0, "ORDER_FILLING_RETURN")],
)
def test_filling_policy_follows_symbol(filling_mode, expected):
    symbol = EURUSD._replace(filling_mode=filling_mode)
    assert trading.pick_filling(mt5, symbol) == getattr(mt5, expected)


def test_close_uses_opposite_side_and_supports_partial():
    buy_position = Position(42, mt5.POSITION_TYPE_BUY, "EURUSD", 0.5, 1.08, 0.0, 0.0, 3.1)
    full = trading.build_close(mt5, EURUSD, TICK, buy_position)
    assert full["type"] == mt5.ORDER_TYPE_SELL
    assert full["price"] == TICK.bid
    assert full["position"] == 42
    assert full["volume"] == 0.5
    partial = trading.build_close(mt5, EURUSD, TICK, buy_position, volume=0.2)
    assert partial["volume"] == 0.2
    sell_position = buy_position._replace(type=mt5.POSITION_TYPE_SELL)
    closing_sell = trading.build_close(mt5, EURUSD, TICK, sell_position)
    assert closing_sell["type"] == mt5.ORDER_TYPE_BUY
    assert closing_sell["price"] == TICK.ask


def test_close_cannot_exceed_position_volume():
    position = Position(42, mt5.POSITION_TYPE_BUY, "EURUSD", 0.5, 1.08, 0.0, 0.0, 0.0)
    with pytest.raises(InvalidOrder):
        trading.build_close(mt5, EURUSD, TICK, position, volume=0.6)


def test_modify_requests():
    position = Position(42, mt5.POSITION_TYPE_BUY, "EURUSD", 0.5, 1.08, 0.0, 0.0, 0.0)
    stops = trading.build_position_stops(mt5, position, sl=1.07, tp=0)
    assert stops == {"action": mt5.TRADE_ACTION_SLTP, "symbol": "EURUSD", "position": 42, "sl": 1.07, "tp": 0.0}

    order = Order(99, mt5.ORDER_TYPE_BUY_LIMIT, "EURUSD", 0.1, 1.08, 0.0, 0.0, mt5.ORDER_TIME_GTC, 0)
    modify = trading.build_modify_order(mt5, order, price=1.079, sl=1.07, tp=1.09)
    assert modify["action"] == mt5.TRADE_ACTION_MODIFY
    assert (modify["order"], modify["price"], modify["type_time"]) == (99, 1.079, mt5.ORDER_TIME_GTC)
    assert trading.build_cancel_order(mt5, order) == {"action": mt5.TRADE_ACTION_REMOVE, "order": 99}


def test_success_codes():
    assert trading.is_success(mt5, mt5.TRADE_RETCODE_DONE)
    assert trading.is_success(mt5, mt5.TRADE_RETCODE_PLACED)
    assert trading.is_success(mt5, mt5.TRADE_RETCODE_DONE_PARTIAL)
    assert not trading.is_success(mt5, mt5.TRADE_RETCODE_NO_MONEY)


def test_order_type_names_round_trip():
    for name in ("buy", "sell", "buy_limit", "sell_limit", "buy_stop", "sell_stop", "buy_stop_limit", "sell_stop_limit"):
        assert trading.order_type_name(mt5, trading.mt5_order_type(mt5, name)) == name
