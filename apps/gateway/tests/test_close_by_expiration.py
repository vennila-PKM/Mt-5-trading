"""Closing a position by an opposite one, and pending orders that expire."""

import pytest
from fastapi.testclient import TestClient

from gateway.api import create_app
from gateway.config import Settings
from gateway.terminal import Terminal

from .fake_mt5 import EURUSD, FakeMT5, Order, Position

TOKEN = "t" * 40
LIMIT = {"symbol": "EURUSD", "type": "buy_limit", "volume": 0.1, "price": 1.08}
UNTIL = 1_700_100_000


@pytest.fixture
def mt5():
    fake = FakeMT5()
    fake.position_list = [
        Position(1, fake.POSITION_TYPE_BUY, "EURUSD", 0.3, 1.08, 0.0, 0.0, 5.0),
        Position(2, fake.POSITION_TYPE_SELL, "EURUSD", 0.1, 1.09, 0.0, 0.0, 2.0),
        Position(3, fake.POSITION_TYPE_BUY, "EURUSD", 0.1, 1.08, 0.0, 0.0, 1.0),
        Position(4, fake.POSITION_TYPE_SELL, "GBPUSD", 0.1, 1.25, 0.0, 0.0, 1.0),
    ]
    return fake


@pytest.fixture
def client(mt5):
    settings = Settings(api_token=TOKEN, quote_interval_s=0.01, monitor_interval_s=0, push_enabled=False)
    with TestClient(create_app(Terminal(mt5), settings), headers={"Authorization": f"Bearer {TOKEN}"}) as c:
        yield c


def test_close_by_sends_both_tickets_once(client, mt5):
    body = {"opposite": 2, "request_id": "close-by-1"}
    assert client.post("/positions/1/close-by", json=body).status_code == 200
    assert client.post("/positions/1/close-by", json=body).json()["duplicate"] is True
    assert len(mt5.sent) == 1
    sent = mt5.sent[0]
    assert (sent["action"], sent["position"], sent["position_by"]) == (mt5.TRADE_ACTION_CLOSE_BY, 1, 2)


@pytest.mark.parametrize(("opposite", "status"), [(1, 400), (3, 400), (4, 400), (99, 404)])
def test_close_by_needs_an_opposite_position_in_the_same_symbol(client, mt5, opposite, status):
    assert client.post("/positions/1/close-by", json={"opposite": opposite}).status_code == status
    assert mt5.send_attempts == 0


def test_orders_are_good_till_cancelled_unless_told_otherwise(client, mt5):
    client.post("/orders", json=LIMIT)
    assert mt5.sent[0]["type_time"] == mt5.ORDER_TIME_GTC and "expiration" not in mt5.sent[0]


@pytest.mark.parametrize(
    ("kind", "time", "type_time"), [("day", None, 1), ("specified", UNTIL, 2), ("specified_day", UNTIL, 3)]
)
def test_expiration_reaches_the_trade_server(client, mt5, kind, time, type_time):
    assert client.post("/orders", json={**LIMIT, "expiration": kind, "expiration_time": time}).status_code == 200
    assert mt5.sent[0]["type_time"] == type_time
    assert mt5.sent[0].get("expiration") == time


def test_expiration_without_its_time_or_not_allowed_is_refused(client, mt5):
    assert client.post("/orders", json={**LIMIT, "expiration": "specified"}).status_code == 400
    mt5.symbols_by_name["EURUSD"] = EURUSD._replace(expiration_mode=1)  # good till cancelled only
    assert client.post("/orders", json={**LIMIT, "expiration": "day"}).status_code == 400
    assert client.post("/orders", json=LIMIT).status_code == 200
    assert len(mt5.sent) == 1


def test_modifying_keeps_the_expiration_unless_given_another(client, mt5):
    mt5.order_list = [Order(9, mt5.ORDER_TYPE_BUY_LIMIT, "EURUSD", 0.1, 1.08, 0.0, 0.0, mt5.ORDER_TIME_SPECIFIED, UNTIL)]
    client.patch("/orders/9", json={"price": 1.07})
    assert (mt5.sent[0]["type_time"], mt5.sent[0]["expiration"]) == (mt5.ORDER_TIME_SPECIFIED, UNTIL)
    client.patch("/orders/9", json={"price": 1.07, "expiration": "gtc"})
    assert mt5.sent[1]["type_time"] == mt5.ORDER_TIME_GTC and "expiration" not in mt5.sent[1]


def test_status_lists_what_the_gateway_can_do(client):
    assert {"close_by", "expiration"} <= set(client.get("/status").json()["features"])
