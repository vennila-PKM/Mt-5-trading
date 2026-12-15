"""An order whose answer was lost can be repeated without being sent twice."""

import threading

import pytest
from fastapi.testclient import TestClient

from gateway.api import create_app
from gateway.config import Settings
from gateway.requests import SETTLE_S, magic_for
from gateway.terminal import Terminal

from .fake_mt5 import Deal, FakeMT5, HistoryOrder, Order, Position

TOKEN = "t" * 40
AUTH = {"Authorization": f"Bearer {TOKEN}"}
ID = "order-0001"
BUY = {"symbol": "EURUSD", "type": "buy", "volume": 0.1, "request_id": ID}


@pytest.fixture
def mt5():
    return FakeMT5()


def make_client(mt5):
    settings = Settings(api_token=TOKEN, quote_interval_s=0.01, monitor_interval_s=0, push_enabled=False)
    return TestClient(create_app(Terminal(mt5, clock=lambda: 1_700_000_000.0), settings), headers=AUTH)


@pytest.fixture
def client(mt5):
    with make_client(mt5) as c:
        yield c


def deal(ticket, magic, *, order=777, volume=0.1, price=1.0850, entry=0, reason=3):
    return Deal(ticket, order, 1_700_000_000, 0, entry, reason, 500, volume, price, 0.0, 0.0, 0.0, 0.0, "EURUSD", "", magic)


def test_repeating_an_order_returns_the_first_result_without_sending_again(client, mt5):
    first = client.post("/orders", json=BUY).json()
    again = client.post("/orders", json=BUY)
    assert again.status_code == 200
    assert again.json() == {**first, "duplicate": True}
    assert len(mt5.sent) == 1
    assert mt5.sent[0]["magic"] == magic_for(ID)


def test_another_id_or_no_id_is_another_order(client, mt5):
    client.post("/orders", json=BUY)
    client.post("/orders", json={**BUY, "request_id": "order-0002"})
    plain = {k: v for k, v in BUY.items() if k != "request_id"}
    client.post("/orders", json=plain)
    client.post("/orders", json=plain)
    assert len(mt5.sent) == 4
    assert "magic" not in mt5.sent[-1]


def test_an_id_cannot_be_reused_for_a_different_order(client, mt5):
    client.post("/orders", json=BUY)
    res = client.post("/orders", json={**BUY, "volume": 0.2})
    assert res.status_code == 400 and res.json()["error"] == "invalid_order"
    assert len(mt5.sent) == 1


@pytest.mark.parametrize("bad", ["short", "has space in it", "x" * 65, "semi;colon"])
def test_malformed_ids_are_refused(client, mt5, bad):
    assert client.post("/orders", json={**BUY, "request_id": bad}).status_code == 422
    assert mt5.send_attempts == 0


def test_a_refused_order_may_be_tried_again_with_the_same_id(client, mt5):
    mt5.send_retcode = mt5.TRADE_RETCODE_INVALID_STOPS
    assert client.post("/orders", json=BUY).status_code == 422
    looked_up = client.get(f"/trade-requests/{ID}").json()
    assert looked_up["state"] == "refused"
    assert looked_up["error"]["retcode"] == mt5.TRADE_RETCODE_INVALID_STOPS and looked_up["error"]["status"] == 422
    mt5.send_retcode = mt5.TRADE_RETCODE_DONE
    ok = client.post("/orders", json=BUY)
    assert ok.status_code == 200 and "duplicate" not in ok.json()


def test_two_copies_at_the_same_time_send_once(client, mt5):
    entered, release, send = threading.Event(), threading.Event(), mt5.order_send

    def slow_send(**request):
        entered.set()
        assert release.wait(5)
        return send(**request)

    mt5.order_send = slow_send
    answers = []
    threads = [threading.Thread(target=lambda: answers.append(client.post("/orders", json=BUY).json())) for _ in range(2)]
    threads[0].start()
    assert entered.wait(5)
    threads[1].start()
    release.set()
    for t in threads:
        t.join(10)
    assert len(mt5.sent) == 1
    assert sorted(a.get("duplicate", False) for a in answers) == [False, True]


def test_looking_up_what_became_of_an_order(client):
    assert client.get(f"/trade-requests/{ID}").json() == {"state": "unknown", "result": None, "error": None}
    result = client.post("/orders", json=BUY).json()
    assert client.get(f"/trade-requests/{ID}").json() == {"state": "done", "result": result, "error": None}
    assert client.get(f"/trade-requests/{ID}", headers={"Authorization": "Bearer no"}).status_code == 401


def test_an_order_is_recognised_after_a_gateway_restart(mt5):
    with make_client(mt5) as first:
        first.post("/orders", json=BUY)
    # Two fills of one order, and the stop loss that closed it later with the same magic.
    magic = magic_for(ID)
    mt5.deal_list = [deal(10, magic, volume=0.04, price=1.0850), deal(11, magic, volume=0.06, price=1.0860),
                     deal(12, magic, order=800, entry=1, reason=4), deal(9, 0)]
    with make_client(mt5) as second:
        assert second.get(f"/trade-requests/{ID}").json()["state"] == "done"
        again = second.post("/orders", json=BUY).json()
    assert len(mt5.sent) == 1
    assert again["duplicate"] is True and (again["order"], again["deal"], again["volume"]) == (777, 10, 0.1)
    assert again["price"] == pytest.approx(1.0856)


def test_pending_orders_are_recognised_after_a_restart(mt5):
    body = {"symbol": "EURUSD", "type": "buy_limit", "volume": 0.1, "price": 1.08, "request_id": ID}
    mt5.order_list = [Order(900, 2, "EURUSD", 0.1, 1.08, 0.0, 0.0, 0, 0, magic_for(ID))]
    with make_client(mt5) as client:
        again = client.post("/orders", json=body).json()
    assert again["order"] == 900 and again["duplicate"] is True and mt5.sent == []


def test_when_mt5_loses_the_answer_the_order_is_not_repeated(client, mt5):
    mt5.lose_link_on_send = True
    lost = client.post("/orders", json=BUY)
    assert lost.status_code == 502 and lost.json()["error"] == "trade_unconfirmed"
    mt5.lose_link_on_send = False
    assert client.post("/orders", json=BUY).json()["error"] == "trade_unconfirmed"  # too early to tell
    assert client.get(f"/trade-requests/{ID}").json()["state"] == "unconfirmed"
    assert mt5.send_attempts == 1
    mt5.deal_list = [deal(10, magic_for(ID))]  # it had been filled
    again = client.post("/orders", json=BUY)
    assert again.status_code == 200 and again.json()["deal"] == 10
    assert mt5.send_attempts == 1


def test_an_order_that_never_turns_up_can_be_sent_again(client, mt5):
    mt5.lose_link_on_send = True
    client.post("/orders", json=BUY)
    mt5.lose_link_on_send = False
    requests = client.app.state.requests
    clock = requests._clock
    requests._clock = lambda: clock() + SETTLE_S + 1
    assert client.get(f"/trade-requests/{ID}").json()["state"] == "unknown"
    res = client.post("/orders", json=BUY)
    assert res.status_code == 200 and "duplicate" not in res.json()
    assert len(mt5.sent) == 1


def test_a_timeout_at_the_trade_server_is_not_a_refusal(client, mt5):
    mt5.send_retcode = 10012
    assert client.post("/orders", json=BUY).json()["error"] == "trade_unconfirmed"
    client.post("/orders", json=BUY)
    assert mt5.send_attempts == 1


def test_not_knowing_is_not_a_refusal(client, mt5, monkeypatch):
    """The check for an earlier copy fails: nothing is sent, and the order is not called refused."""
    monkeypatch.setattr(mt5, "history_deals_get", lambda *a: mt5.fail(-10004, "No IPC connection"))
    assert client.post("/orders", json=BUY).status_code == 502
    assert client.get(f"/trade-requests/{ID}").status_code == 502
    assert mt5.send_attempts == 0


def test_a_partial_close_is_not_repeated(client, mt5):
    mt5.position_list = [Position(42, mt5.POSITION_TYPE_BUY, "EURUSD", 0.5, 1.08, 0.0, 0.0, 3.1)]
    body = {"volume": 0.2, "request_id": "close-0001"}
    assert client.post("/positions/42/close", json=body).status_code == 200
    assert client.post("/positions/42/close", json=body).json()["duplicate"] is True
    assert len(mt5.sent) == 1
    # A full close repeated after the position is gone reports the close, not "position not found".
    whole = {"request_id": "close-0002"}
    client.post("/positions/42/close", json=whole)
    mt5.position_list = []
    assert client.post("/positions/42/close", json=whole).json()["duplicate"] is True


def test_cancelled_orders_count_as_sent_but_rejected_ones_do_not(client, mt5, monkeypatch):
    history = [HistoryOrder(900, 2, 2, "EURUSD", 0.1, 1.08, magic_for(ID)), HistoryOrder(901, 5, 2, "EURUSD", 0.1, 1.08, magic_for("order-0002"))]
    monkeypatch.setattr(mt5, "history_orders_get", lambda *a, **k: tuple(history))
    assert client.get(f"/trade-requests/{ID}").json()["state"] == "done"
    assert client.get("/trade-requests/order-0002").json()["state"] == "unknown"
