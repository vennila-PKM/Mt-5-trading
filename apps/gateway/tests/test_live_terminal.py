"""Live tests against a real MT5 terminal, through the gateway API.

Skipped unless MT5_LIVE_TEST=1 (Windows, MT5 terminal installed). They attach to the
account the terminal is logged into, or log in with MT5_TEST_LOGIN / MT5_TEST_PASSWORD /
MT5_TEST_SERVER when those are set. They refuse to run on anything but a DEMO account.

Read-only by default. MT5_LIVE_TRADE=1 additionally places, modifies and closes small
orders on the demo account (needs "Algo Trading" enabled in the terminal).
"""

from __future__ import annotations

import os
import sys
import time

import pytest
from fastapi.testclient import TestClient

from gateway.api import create_app
from gateway.config import Settings
from gateway.terminal import Terminal

pytestmark = pytest.mark.skipif(
    os.environ.get("MT5_LIVE_TEST") != "1" or sys.platform != "win32",
    reason="set MT5_LIVE_TEST=1 on Windows with an MT5 terminal installed",
)
live_trade = pytest.mark.skipif(os.environ.get("MT5_LIVE_TRADE") != "1", reason="set MT5_LIVE_TRADE=1 to place demo orders")

TOKEN = "live-test-token-" + "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
SYMBOL = os.environ.get("MT5_TEST_SYMBOL", "EURUSD")
TIMEFRAMES = ["M1", "M2", "M3", "M4", "M5", "M6", "M10", "M12", "M15", "M20", "M30",
              "H1", "H2", "H3", "H4", "H6", "H8", "H12", "D1", "W1", "MN1"]


@pytest.fixture(scope="module")
def client():
    import MetaTrader5 as mt5

    terminal = Terminal(mt5, path=os.environ.get("MT5_TERMINAL_PATH") or None)
    with TestClient(create_app(terminal, Settings(api_token=TOKEN))) as c:
        if os.environ.get("MT5_TEST_LOGIN"):
            res = c.post("/session/login", headers=AUTH, json={
                "login": int(os.environ["MT5_TEST_LOGIN"]),
                "password": os.environ["MT5_TEST_PASSWORD"],
                "server": os.environ["MT5_TEST_SERVER"],
            })
            assert res.status_code == 200, res.text
        account = c.get("/account", headers=AUTH).json()
        if account.get("trade_mode") != mt5.ACCOUNT_TRADE_MODE_DEMO:
            pytest.exit("Refusing to run live tests: the terminal is not on a DEMO account.", returncode=3)
        c.put(f"/symbols/{SYMBOL}/watch", headers=AUTH)
        yield c


def test_status_and_account(client):
    status = client.get("/status", headers=AUTH).json()
    assert status["connected"] is True
    account = client.get("/account", headers=AUTH).json()
    assert account["equity"] > 0 and account["currency"]


def test_symbol_list_and_spec(client):
    names = {s["name"] for s in client.get("/symbols", headers=AUTH).json()}
    assert SYMBOL in names
    spec = client.get(f"/symbols/{SYMBOL}", headers=AUTH).json()["spec"]
    assert spec["digits"] > 0 and spec["volumeMin"] > 0 and spec["contractSize"] > 0


def test_market_book(client):
    """Depth arrives shortly after the first request subscribes; sells sit above buys."""
    book = {"available": True, "levels": []}
    deadline = time.time() + 5
    while time.time() < deadline:
        book = client.get(f"/symbols/{SYMBOL}/book", headers=AUTH).json()
        if not book["available"] or book["levels"]:
            break
        time.sleep(0.25)
    if not book["available"]:
        pytest.skip(f"the broker publishes no market depth for {SYMBOL}")
    levels = book["levels"]
    assert levels, "no depth levels within 5 s"
    assert {level["type"] for level in levels} <= {1, 2, 3, 4}
    sells = [level["price"] for level in levels if level["type"] == 1]
    buys = [level["price"] for level in levels if level["type"] == 2]
    if sells and buys:
        assert min(sells) >= max(buys)
    assert client.delete(f"/symbols/{SYMBOL}/book", headers=AUTH).status_code == 204


def test_live_tick(client):
    tick = client.get(f"/symbols/{SYMBOL}/tick", headers=AUTH).json()
    assert tick["ask"] >= tick["bid"] > 0


@pytest.mark.parametrize("timeframe", TIMEFRAMES)
def test_bars_for_every_timeframe(client, timeframe):
    res = client.get(f"/symbols/{SYMBOL}/rates?timeframe={timeframe}&count=10", headers=AUTH)
    assert res.status_code == 200, res.text
    bars = res.json()
    assert bars, f"no bars for {timeframe}"
    assert all(b["low"] <= min(b["open"], b["close"]) and b["high"] >= max(b["open"], b["close"]) for b in bars)
    assert [b["time"] for b in bars] == sorted(b["time"] for b in bars)


def test_history_endpoints(client):
    assert client.get("/history/deals", headers=AUTH).status_code == 200
    assert client.get("/history/orders", headers=AUTH).status_code == 200


def test_order_check_reports_margin(client):
    spec = client.get(f"/symbols/{SYMBOL}", headers=AUTH).json()["spec"]
    res = client.post("/orders/check", headers=AUTH, json={"symbol": SYMBOL, "type": "buy", "volume": spec["volumeMin"]})
    # 10027 = Algo Trading disabled in the terminal; anything else must be a clean pass.
    if res.status_code == 422 and res.json()["retcode"] == 10027:
        pytest.skip("Algo Trading is disabled in the terminal")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["margin_order"] > 0
    # Nothing else open for the symbol: the order adds exactly what it needs on its own.
    if not client.get(f"/positions?symbol={SYMBOL}", headers=AUTH).json():
        assert body["margin_added"] == pytest.approx(body["margin_order"], abs=0.05)


def test_stream_delivers_live_ticks(client):
    with client.websocket_connect("/stream") as ws:
        ws.send_json({"type": "auth", "token": TOKEN})
        ws.send_json({"type": "subscribe", "symbols": [SYMBOL]})
        seen = set()
        deadline = time.time() + 20
        while time.time() < deadline and not {"ticks", "account"} <= seen:
            seen.add(ws.receive_json()["type"])
        assert {"ticks", "account"} <= seen


@live_trade
def test_market_round_trip_with_partial_close(client):
    spec = client.get(f"/symbols/{SYMBOL}", headers=AUTH).json()["spec"]
    step = spec["volumeStep"]
    volume = round(max(spec["volumeMin"], step) * 2, 8)

    opened = client.post("/orders", headers=AUTH, json={"symbol": SYMBOL, "type": "buy", "volume": volume, "comment": "gateway live test"})
    assert opened.status_code == 200, opened.text
    ticket = opened.json()["order"]
    positions = [p for p in client.get("/positions", headers=AUTH).json() if p["ticket"] == ticket]
    assert len(positions) == 1 and positions[0]["volume"] == pytest.approx(volume)

    tick = client.get(f"/symbols/{SYMBOL}/tick", headers=AUTH).json()
    distance = 500 * spec["point"]
    sl, tp = round(tick["bid"] - distance, spec["digits"]), round(tick["bid"] + distance, spec["digits"])
    modified = client.patch(f"/positions/{ticket}", headers=AUTH, json={"sl": sl, "tp": tp})
    assert modified.status_code == 200, modified.text
    position = next(p for p in client.get("/positions", headers=AUTH).json() if p["ticket"] == ticket)
    assert position["sl"] == pytest.approx(sl) and position["tp"] == pytest.approx(tp)

    partial = client.post(f"/positions/{ticket}/close", headers=AUTH, json={"volume": volume / 2})
    assert partial.status_code == 200, partial.text
    position = next(p for p in client.get("/positions", headers=AUTH).json() if p["ticket"] == ticket)
    assert position["volume"] == pytest.approx(volume / 2)

    closed = client.post(f"/positions/{ticket}/close", headers=AUTH)
    assert closed.status_code == 200, closed.text
    assert not [p for p in client.get("/positions", headers=AUTH).json() if p["ticket"] == ticket]

    deals = [d for d in client.get("/history/deals", headers=AUTH).json() if d["position_id"] == ticket]
    assert len(deals) == 3  # open, partial close, final close


@live_trade
def test_pending_order_place_modify_cancel(client):
    spec = client.get(f"/symbols/{SYMBOL}", headers=AUTH).json()["spec"]
    tick = client.get(f"/symbols/{SYMBOL}/tick", headers=AUTH).json()
    far = 2000 * spec["point"]
    price = round(tick["ask"] - far, spec["digits"])

    placed = client.post("/orders", headers=AUTH, json={"symbol": SYMBOL, "type": "buy_limit", "volume": spec["volumeMin"], "price": price})
    assert placed.status_code == 200, placed.text
    ticket = placed.json()["order"]
    assert any(o["ticket"] == ticket for o in client.get("/orders", headers=AUTH).json())

    new_price = round(price - 100 * spec["point"], spec["digits"])
    modified = client.patch(f"/orders/{ticket}", headers=AUTH, json={"price": new_price})
    assert modified.status_code == 200, modified.text
    order = next(o for o in client.get("/orders", headers=AUTH).json() if o["ticket"] == ticket)
    assert order["price_open"] == pytest.approx(new_price)

    cancelled = client.delete(f"/orders/{ticket}", headers=AUTH)
    assert cancelled.status_code == 200, cancelled.text
    assert not any(o["ticket"] == ticket for o in client.get("/orders", headers=AUTH).json())


@live_trade
def test_invalid_stops_are_rejected_by_the_server(client):
    tick = client.get(f"/symbols/{SYMBOL}/tick", headers=AUTH).json()
    spec = client.get(f"/symbols/{SYMBOL}", headers=AUTH).json()["spec"]
    # A buy with its stop loss above the market is invalid; the server must refuse it.
    res = client.post("/orders", headers=AUTH, json={
        "symbol": SYMBOL, "type": "buy", "volume": spec["volumeMin"], "sl": round(tick["ask"] + 0.01, spec["digits"]),
    })
    assert res.status_code == 422
    assert res.json()["retcode"] == 10016  # TRADE_RETCODE_INVALID_STOPS
