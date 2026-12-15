from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from gateway.api import create_app
from gateway.config import Settings
from gateway.terminal import Terminal

from .fake_mt5 import FakeMT5, Order, Position

TOKEN = "t" * 40
AUTH = {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture
def mt5():
    return FakeMT5()


@pytest.fixture
def client(mt5):
    # The background alert / trade check is off; tests call app.state.monitor.check() themselves.
    settings = Settings(api_token=TOKEN, quote_interval_s=0.01, monitor_interval_s=0)
    # Fixed clock matching the fake tick time, so the server-time offset is a stable 0.
    app = create_app(Terminal(mt5, clock=lambda: 1_700_000_000.0), settings)
    with TestClient(app) as c:
        yield c


def test_health_is_open_but_everything_else_needs_the_token(client):
    assert client.get("/health").json() == {"ok": True}
    assert client.get("/account").status_code == 401
    assert client.get("/account", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert client.get("/account", headers=AUTH).status_code == 200


def test_the_api_description_is_off_unless_asked_for(mt5):
    for enabled, status in ((False, 404), (True, 200)):
        settings = Settings(api_token=TOKEN, monitor_interval_s=0, push_enabled=False, docs_enabled=enabled)
        with TestClient(create_app(Terminal(mt5), settings)) as c:
            assert [c.get(path).status_code for path in ("/docs", "/redoc", "/openapi.json")] == [status] * 3


def test_login_success_and_failure(client):
    ok = client.post("/session/login", headers=AUTH, json={"login": 12345, "password": "secret", "server": "Demo-Server"})
    assert ok.status_code == 200
    assert ok.json()["login"] == 12345
    bad = client.post("/session/login", headers=AUTH, json={"login": 12345, "password": "nope", "server": "Demo-Server"})
    assert bad.status_code == 400
    assert bad.json()["error"] == "login_failed"


def test_symbol_spec_maps_to_trading_core_fields(client):
    body = client.get("/symbols/EURUSD", headers=AUTH).json()
    assert body["spec"]["calcMode"] == "forex"
    assert body["spec"]["contractSize"] == 100000.0
    assert body["spec"]["volumeStep"] == 0.01
    assert client.get("/symbols/NOPE", headers=AUTH).status_code == 404


def test_rates_are_plain_json(client):
    bars = client.get("/symbols/EURUSD/rates?timeframe=H1&count=3", headers=AUTH).json()
    assert len(bars) == 3
    assert set(bars[0]) >= {"time", "open", "high", "low", "close", "tick_volume"}
    assert client.get("/symbols/EURUSD/rates?timeframe=H7", headers=AUTH).status_code == 422


def test_market_book_levels_and_release(client, mt5):
    res = client.get("/symbols/EURUSD/book", headers=AUTH)
    assert res.status_code == 200
    book = res.json()
    assert book["available"] is True
    assert [(level["type"], level["price"]) for level in book["levels"]] == [
        (1, 1.0853), (1, 1.08525), (2, 1.0852), (2, 1.08515),
    ]
    assert set(book["levels"][0]) == {"type", "price", "volume", "volume_dbl"}
    assert "EURUSD" in mt5.book_subscribed
    assert client.delete("/symbols/EURUSD/book", headers=AUTH).status_code == 204
    assert "EURUSD" not in mt5.book_subscribed
    # Releasing again is harmless.
    assert client.delete("/symbols/EURUSD/book", headers=AUTH).status_code == 204


def test_market_book_unavailable_is_not_an_error(client):
    # The broker publishes no depth for GBPUSD: the package fails yet reports "Success".
    res = client.get("/symbols/GBPUSD/book", headers=AUTH)
    assert res.status_code == 200
    assert res.json() == {"available": False, "levels": []}


def test_market_book_unknown_symbol_is_404(client):
    assert client.get("/symbols/NOPE/book", headers=AUTH).status_code == 404


def test_market_order_is_checked_then_sent(client, mt5):
    res = client.post("/orders", headers=AUTH, json={"symbol": "EURUSD", "type": "buy", "volume": 0.1, "sl": 1.08})
    assert res.status_code == 200
    assert res.json()["retcode"] == mt5.TRADE_RETCODE_DONE
    assert len(mt5.checked) == 1 and len(mt5.sent) == 1
    assert mt5.sent[0]["price"] == 1.08462


def test_failed_check_never_reaches_the_server(client, mt5):
    mt5.check_retcode = mt5.TRADE_RETCODE_NO_MONEY
    res = client.post("/orders", headers=AUTH, json={"symbol": "EURUSD", "type": "buy", "volume": 50})
    assert res.status_code == 422
    assert res.json() == {"error": "trade_rejected", "stage": "check", "retcode": 10019, "comment": "No money"}
    assert mt5.sent == []


def test_server_rejection_is_reported_not_hidden(client, mt5):
    mt5.send_retcode = mt5.TRADE_RETCODE_INVALID_STOPS
    res = client.post("/orders", headers=AUTH, json={"symbol": "EURUSD", "type": "sell", "volume": 0.1})
    assert res.status_code == 422
    assert res.json()["stage"] == "send"
    assert res.json()["retcode"] == 10016


def test_pending_order_without_price_is_a_bad_request(client, mt5):
    res = client.post("/orders", headers=AUTH, json={"symbol": "EURUSD", "type": "buy_stop", "volume": 0.1})
    assert res.status_code == 400
    assert mt5.checked == []


def test_order_check_endpoint_returns_margin(client, mt5):
    res = client.post("/orders/check", headers=AUTH, json={"symbol": "EURUSD", "type": "buy", "volume": 0.1})
    assert res.status_code == 200
    assert res.json()["margin"] == 1085.0
    assert mt5.sent == []


def test_order_check_separates_the_order_from_the_account(client, mt5):
    """MT5's margin covers every open position; the order's own share is given next to it."""
    mt5.account = mt5.account._replace(margin=1000.0)
    buy = client.post("/orders/check", headers=AUTH, json={"symbol": "EURUSD", "type": "buy", "volume": 0.1}).json()
    assert (buy["margin"], buy["margin_added"], buy["margin_order"]) == (1085.0, 85.0, 108.46)
    assert mt5.margin_calls[-1] == (mt5.ORDER_TYPE_BUY, "EURUSD", 0.1, 1.08462)
    limit = {"symbol": "EURUSD", "type": "sell_stop_limit", "volume": 0.1, "price": 1.07, "stoplimit": 1.075}
    client.post("/orders/check", headers=AUTH, json=limit)
    assert mt5.margin_calls[-1] == (mt5.ORDER_TYPE_SELL, "EURUSD", 0.1, 1.075)  # it fills at the limit price
    mt5.calc_margin = None
    assert client.post("/orders/check", headers=AUTH, json=limit).json()["margin_order"] is None


def test_position_close_partial_and_modify(client, mt5):
    mt5.position_list = [Position(42, mt5.POSITION_TYPE_BUY, "EURUSD", 0.5, 1.08, 0.0, 0.0, 3.1)]
    res = client.post("/positions/42/close", headers=AUTH, json={"volume": 0.2})
    assert res.status_code == 200
    assert mt5.sent[-1]["volume"] == 0.2 and mt5.sent[-1]["position"] == 42
    assert client.post("/positions/42/close", headers=AUTH).status_code == 200
    assert mt5.sent[-1]["volume"] == 0.5
    assert mt5.sent[-1]["deviation"] == 20  # the gateway default
    assert client.post("/positions/42/close", headers=AUTH, json={"deviation": 5}).status_code == 200
    assert mt5.sent[-1]["deviation"] == 5
    assert client.post("/positions/42/close", headers=AUTH, json={"deviation": -1}).status_code == 422
    assert client.patch("/positions/42", headers=AUTH, json={"sl": 1.07, "tp": 1.1}).status_code == 200
    assert mt5.sent[-1]["action"] == mt5.TRADE_ACTION_SLTP
    assert client.post("/positions/7/close", headers=AUTH).status_code == 404


def test_pending_order_modify_and_cancel(client, mt5):
    mt5.order_list = [Order(99, mt5.ORDER_TYPE_BUY_LIMIT, "EURUSD", 0.1, 1.08, 0.0, 0.0, mt5.ORDER_TIME_GTC, 0)]
    mt5.send_retcode = mt5.TRADE_RETCODE_DONE
    assert client.patch("/orders/99", headers=AUTH, json={"price": 1.079}).status_code == 200
    assert mt5.sent[-1]["action"] == mt5.TRADE_ACTION_MODIFY
    assert client.delete("/orders/99", headers=AUTH).status_code == 200
    assert mt5.sent[-1] == {"action": mt5.TRADE_ACTION_REMOVE, "order": 99}


def test_history_defaults_to_last_30_days_in_utc(client, mt5):
    assert client.get("/history/deals", headers=AUTH).status_code == 200
    start, end = mt5.history_calls[-1]
    assert start.tzinfo is not None and end.tzinfo is not None
    assert 29.9 < (end - start).total_seconds() / 86400 < 30.1
    res = client.get("/history/orders?from=2026-01-01T00:00:00&to=2026-02-01T00:00:00", headers=AUTH)
    assert res.status_code == 200
    assert mt5.history_calls[-1][0] == datetime(2026, 1, 1, tzinfo=timezone.utc)
    assert client.get("/history/deals?from=2026-02-01T00:00:00&to=2026-01-01T00:00:00", headers=AUTH).status_code == 400


def test_terminal_errors_map_to_502(client, mt5):
    mt5.connected = False
    mt5.fail(-10004, "No IPC connection")
    res = client.get("/account", headers=AUTH)
    assert res.status_code == 502
    assert res.json()["code"] == -10004


def test_stream_requires_auth(client):
    with client.websocket_connect("/stream") as ws:
        ws.send_json({"type": "auth", "token": "wrong"})
        with pytest.raises(Exception):
            ws.receive_json()


def test_stream_sends_ticks_account_positions_and_orders(client):
    with client.websocket_connect("/stream") as ws:
        ws.send_json({"type": "auth", "token": TOKEN})
        ws.send_json({"type": "subscribe", "symbols": ["EURUSD"]})
        seen = set()
        for _ in range(20):
            msg = ws.receive_json()
            seen.add(msg["type"])
            if msg["type"] == "ticks":
                tick = msg["data"]["EURUSD"]
                assert tick["ask"] == 1.08462
                assert (tick["bidhigh"], tick["bidlow"], tick["price_change"]) == (1.0890, 1.0811, 0.27)
            if {"ticks", "account", "positions", "orders"} <= seen:
                break
        assert {"ticks", "account", "positions", "orders"} <= seen


def test_watched_symbols_carry_quote_fields(client):
    all_names = [s["name"] for s in client.get("/symbols", headers=AUTH).json()]
    assert all_names == ["EURUSD", "GBPUSD"]
    watched = client.get("/symbols?watched=true", headers=AUTH).json()
    assert [s["name"] for s in watched] == ["EURUSD"]
    row = watched[0]
    assert (row["bidhigh"], row["bidlow"], row["price_change"], row["trade_mode"]) == (1.089, 1.0811, 0.27, 4)
    assert "bid" not in client.get("/symbols", headers=AUTH).json()[0]


def test_symbol_search_ranks_and_limits(client, mt5):
    mt5.symbols_by_name["XAUUSD"] = mt5.symbols_by_name["EURUSD"]._replace(name="XAUUSD", description="Gold vs US Dollar")
    mt5.symbols_by_name["EURGBP"] = mt5.symbols_by_name["EURUSD"]._replace(name="EURGBP", description="Euro vs Pound")
    names = lambda url: [s["name"] for s in client.get(url, headers=AUTH).json()]  # noqa: E731
    assert names("/symbols?q=eur") == ["EURGBP", "EURUSD"]
    assert names("/symbols?q=gbp") == ["GBPUSD", "EURGBP"]  # prefix match before "contains"
    assert names("/symbols?q=gold") == ["XAUUSD"]  # description match
    assert names("/symbols?q=usd&limit=2") == ["EURUSD", "GBPUSD"]
    assert names("/symbols?q=") == ["EURGBP", "EURUSD", "GBPUSD", "XAUUSD"]
    assert client.get("/symbols?q=x&limit=0", headers=AUTH).status_code == 422
