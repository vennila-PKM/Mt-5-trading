"""Live demo-account check of close by and expirations. Runs only with MT5_LIVE_TRADE=1.

Opens two small opposite positions and closes one by the other, and places pending orders far from the
market with each expiration the symbol allows. Everything it opened is closed or removed again.
"""

import os
import sys
import time

import pytest

pytestmark = pytest.mark.skipif(
    sys.platform != "win32" or os.environ.get("MT5_LIVE_TRADE") != "1", reason="set MT5_LIVE_TRADE=1 to trade on a demo account"
)

SYMBOL = os.environ.get("MT5_LIVE_SYMBOL", "EURUSD")


@pytest.fixture(scope="module")
def terminal():
    import MetaTrader5 as mt5

    from gateway.terminal import Terminal

    t = Terminal(mt5)
    t.start()
    account = t.account()
    if account["trade_mode"] != mt5.ACCOUNT_TRADE_MODE_DEMO:
        pytest.skip("not a demo account")
    if not t.status()["terminal"]["trade_allowed"]:
        pytest.skip("Algo Trading is off")
    yield t
    t.stop()


def positions_by_magic(t, magics):
    return {p["magic"]: p for p in t.positions(SYMBOL) if p["magic"] in magics}


def test_close_by_round_trip(terminal):
    from gateway.requests import TradeRequests, magic_for

    if terminal.account()["margin_mode"] != 2:
        pytest.skip("not a hedging account")
    requests = TradeRequests(terminal)
    volume = terminal.symbol(SYMBOL)["volume_min"]
    stamp = int(time.time())
    ids = {side: f"live-{side}-{stamp}" for side in ("buy", "sell")}
    magics = {magic_for(i) for i in ids.values()}
    try:
        for side, request_id in ids.items():
            size = volume * (2 if side == "buy" else 1)
            requests.submit(request_id, {"t": side}, lambda s=side, v=size: terminal.order_request(order_type=s, symbol=SYMBOL, volume=v))
        open_now = positions_by_magic(terminal, magics)
        buy, sell = (open_now[magic_for(ids[s])] for s in ("buy", "sell"))
        close_id = f"live-closeby-{stamp}"
        result = requests.submit(close_id, {"t": "by"}, lambda: terminal.close_by_request(buy["ticket"], sell["ticket"]))
        print("close by result", result)
        time.sleep(1)
        left = positions_by_magic(terminal, magics)
        print("left", left)
        assert [p["ticket"] for p in left.values()] == [buy["ticket"]]
        assert left[magic_for(ids["buy"])]["volume"] == pytest.approx(volume)
        # A new gateway process must recognise the request from MT5's records.
        state, found, _ = TradeRequests(terminal).outcome(close_id)
        print("looked up", state, found)
        assert state == "done"
    finally:
        for p in positions_by_magic(terminal, magics).values():
            terminal.send(terminal.close_request(p["ticket"]))
    assert not positions_by_magic(terminal, magics)


def test_expirations_are_accepted_and_kept(terminal):
    info = terminal.symbol(SYMBOL)
    price = round(info["bid"] * 0.9, info["digits"])
    now = int(terminal.server_time_msc() // 1000)
    tomorrow = (now // 86400 + 3) * 86400
    cases = {"gtc": None, "day": None, "specified": now - now % 60 + 2 * 86400, "specified_day": tomorrow}
    for bit, (kind, until) in enumerate(cases.items()):
        if not info["expiration_mode"] & (1 << bit):
            continue
        placed = terminal.send(
            terminal.order_request(
                order_type="buy_limit", symbol=SYMBOL, volume=info["volume_min"], price=price, expiration=kind, expiration_time=until
            )
        )
        try:
            order = next(o for o in terminal.orders(SYMBOL) if o["ticket"] == placed["order"])
            print(kind, until, order["type_time"], order["time_expiration"])
            assert order["type_time"] == bit
            if until:
                assert order["time_expiration"] == until
            terminal.send(terminal.modify_order_request(order["ticket"], round(price * 0.99, info["digits"]), 0, 0))
            kept = next(o for o in terminal.orders(SYMBOL) if o["ticket"] == placed["order"])
            assert (kept["type_time"], kept["time_expiration"]) == (order["type_time"], order["time_expiration"])
        finally:
            terminal.send(terminal.cancel_order_request(placed["order"]))
