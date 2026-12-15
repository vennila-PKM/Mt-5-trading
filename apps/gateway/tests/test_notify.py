"""Price alerts and trade notifications, against the fake terminal."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from gateway import notify
from gateway.api import create_app
from gateway.config import Settings
from gateway.notify import Store
from gateway.terminal import Terminal

from .fake_mt5 import Deal, FakeMT5, HistoryOrder, Order, Position, Tick

TOKEN = "t" * 40
AUTH = {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture
def mt5():
    return FakeMT5()


@pytest.fixture
def app(mt5, tmp_path):
    settings = Settings(api_token=TOKEN, quote_interval_s=0.01, monitor_interval_s=0, data_dir=tmp_path)
    return create_app(Terminal(mt5, clock=lambda: 1_700_000_000.0), settings)


@pytest.fixture
def client(app):
    with TestClient(app) as c:
        yield c


def check(app) -> None:
    app.state.monitor.check()


def titles(client) -> list[tuple[str, str]]:
    """(title, body) of every notification, oldest first."""
    items = client.get("/notifications", headers=AUTH).json()["items"]
    return [(n["title"], n["body"]) for n in reversed(items)]


def deal(ticket: int, **fields) -> Deal:
    base = dict(ticket=ticket, order=ticket, time=1_700_000_000, type=0, entry=0, reason=0, position_id=500,
                volume=0.1, price=1.085, profit=0.0, swap=0.0, commission=0.0, fee=0.0, symbol="EURUSD", comment="")
    return Deal(**{**base, **fields})


def set_bid(mt5, bid: float) -> None:
    mt5.tick_by_name["EURUSD"] = mt5.tick_by_name["EURUSD"]._replace(bid=bid, ask=bid + 0.00012)


# -- trade events ------------------------------------------------------------------------------


def test_first_check_records_existing_activity_without_notifying(client, app, mt5):
    mt5.deal_list = [deal(1), deal(2, entry=1, profit=5.0)]
    mt5.order_list = [Order(900, 2, "EURUSD", 0.1, 1.08, 0.0, 0.0, 0, 0)]
    check(app)
    check(app)
    assert titles(client) == []


def test_unanswered_terminal_does_not_replay_old_activity(client, app, mt5, monkeypatch):
    mt5.deal_list = [deal(1), deal(2, entry=1, profit=5.0)]
    mt5.order_list = [Order(900, 2, "EURUSD", 0.1, 1.08, 0.0, 0.0, 0, 0)]
    check(app)
    # The terminal answers None while it reconnects; those passes must not reset what was seen.
    monkeypatch.setattr(mt5, "history_deals_get", lambda *a, **k: None)
    check(app)
    monkeypatch.undo()
    monkeypatch.setattr(mt5, "orders_get", lambda *a, **k: None)
    check(app)
    monkeypatch.undo()
    check(app)
    assert titles(client) == []


def test_price_alerts_still_checked_while_history_is_unavailable(client, app, mt5, monkeypatch):
    check(app)
    client.post("/alerts", json={"symbol": "EURUSD", "condition": "above", "price": 1.2}, headers=AUTH)
    monkeypatch.setattr(mt5, "history_deals_get", lambda *a, **k: None)
    set_bid(mt5, 1.25)
    check(app)
    assert [t for t, _ in titles(client)] == ["Price alert: EURUSD"]


def test_incomplete_first_look_at_history_does_not_replay_it(client, app, mt5):
    # Right after connecting, the terminal can answer with less history than it has.
    old = [deal(1, time=1_699_990_000), deal(2, entry=1, profit=5.0, time=1_699_990_100)]
    check(app)  # sees no deals at all
    mt5.deal_list = old
    check(app)
    assert titles(client) == []
    mt5.deal_list = old + [deal(3, time=1_700_000_000)]  # made now
    check(app)
    assert titles(client) == [("Position opened", "Buy 0.1 EURUSD at 1.08500")]


def test_restart_does_not_repeat_reported_deals_but_catches_up(mt5, tmp_path):
    settings = Settings(api_token=TOKEN, quote_interval_s=0.01, monitor_interval_s=0, data_dir=tmp_path)

    def run() -> tuple:
        app = create_app(Terminal(mt5, clock=lambda: 1_700_000_000.0), settings)
        return app, TestClient(app)

    app, client = run()
    with client:
        mt5.deal_list = [deal(1)]
        check(app)  # baseline
        mt5.deal_list = [deal(1), deal(2, entry=1, type=1, profit=3.0)]
        check(app)
        assert [t for t, _ in titles(client)] == ["Position closed"]
    mt5.deal_list = [deal(1), deal(2, entry=1, type=1, profit=3.0), deal(3)]  # while the gateway is stopped
    app, client = run()
    with client:
        check(app)
        check(app)
        assert [t for t, _ in titles(client)] == ["Position closed", "Position opened"]


def test_deals_become_notifications(client, app, mt5):
    check(app)
    mt5.deal_list = [
        deal(10, type=0, entry=0, price=1.08519),
        deal(11, type=1, entry=1, reason=5, price=1.0861, profit=1.2, swap=-0.05, commission=-0.1),
        deal(12, type=1, entry=1, reason=4, price=1.084, profit=-2.5),
        deal(13, type=2, entry=0, profit=100.0, symbol="", volume=0.0, price=0.0),
        deal(14, type=2, entry=0, profit=-40.0, symbol="", volume=0.0, price=0.0),
        deal(15, type=7, entry=0, profit=-1.0),  # a commission charge: not reported
    ]
    check(app)
    assert titles(client) == [
        ("Position opened", "Buy 0.1 EURUSD at 1.08519"),
        ("Take profit hit", "Sell 0.1 EURUSD at 1.08610 · result +1.05 USD"),
        ("Stop loss hit", "Sell 0.1 EURUSD at 1.08400 · result -2.50 USD"),
        ("Deposit", "+100.00 USD"),
        ("Withdrawal", "-40.00 USD"),
    ]
    check(app)
    assert len(titles(client)) == 5  # each deal is reported once


def test_closing_part_of_a_position_says_so(client, app, mt5):
    check(app)
    mt5.position_list = [Position(500, 0, "EURUSD", 0.05, 1.085, 0.0, 0.0, 0.0)]
    mt5.deal_list = [deal(20, type=1, entry=1, volume=0.05, price=1.086, profit=0.5)]
    check(app)
    mt5.position_list = []
    mt5.deal_list.append(deal(21, type=1, entry=1, volume=0.05, price=1.087, profit=1.0))
    check(app)
    assert [t for t, _ in titles(client)] == ["Position partly closed", "Position closed"]


def test_pending_orders_placed_and_removed(client, app, mt5):
    check(app)
    mt5.order_list = [Order(900, 2, "EURUSD", 0.1, 1.08, 0.0, 0.0, 0, 0), Order(901, 5, "EURUSD", 0.2, 1.07, 0.0, 0.0, 0, 0)]
    check(app)
    # 900 is cancelled; 901 fills (its deal reports it, so the order itself is quiet).
    mt5.order_list = []
    mt5.history_order_list = [HistoryOrder(900, 2, 2, "EURUSD", 0.1, 1.08), HistoryOrder(901, 4, 5, "EURUSD", 0.2, 1.07)]
    check(app)
    assert titles(client) == [
        ("Order placed", "Buy limit 0.1 EURUSD at 1.08000"),
        ("Order placed", "Sell stop 0.2 EURUSD at 1.07000"),
        ("Order cancelled", "Buy limit 0.1 EURUSD at 1.08000"),
    ]


def test_switching_account_starts_afresh(client, app, mt5):
    check(app)
    mt5.account = mt5.account._replace(login=777)
    mt5.deal_list = [deal(30)]
    check(app)  # baseline for the new account: deal 30 already existed
    assert titles(client) == []


# -- price alerts ------------------------------------------------------------------------------


def test_price_alert_fires_once_and_can_be_rearmed(client, app, mt5):
    res = client.post("/alerts", headers=AUTH, json={"symbol": "EURUSD", "condition": "above", "price": 1.085, "comment": "breakout"})
    assert res.status_code == 201
    alert = res.json()
    assert (alert["field"], alert["enabled"], alert["triggered"]) == ("bid", True, None)
    check(app)
    assert titles(client) == []  # bid 1.08450 is below 1.085
    set_bid(mt5, 1.08503)
    check(app)
    check(app)
    assert titles(client) == [("Price alert: EURUSD", "Bid 1.08503 ≥ 1.08500 · breakout")]
    stored = client.get("/alerts", headers=AUTH).json()[0]
    assert stored["enabled"] is False and stored["triggered"] is not None

    rearmed = client.patch(f"/alerts/{alert['id']}", headers=AUTH, json={"enabled": True, "price": 1.09}).json()
    assert (rearmed["enabled"], rearmed["triggered"], rearmed["price"]) == (True, None, 1.09)


def test_below_alert_on_the_ask(client, app, mt5):
    client.post("/alerts", headers=AUTH, json={"symbol": "EURUSD", "field": "ask", "condition": "below", "price": 1.084})
    set_bid(mt5, 1.0839)  # ask 1.08402: not yet
    check(app)
    set_bid(mt5, 1.0838)  # ask 1.08392
    check(app)
    assert titles(client) == [("Price alert: EURUSD", "Ask 1.08392 ≤ 1.08400")]


def test_alert_validation_and_delete(client):
    assert client.post("/alerts", headers=AUTH, json={"symbol": "NOPE", "condition": "above", "price": 1}).status_code == 404
    assert client.post("/alerts", headers=AUTH, json={"symbol": "EURUSD", "condition": "above", "price": 0}).status_code == 422
    assert client.post("/alerts", headers=AUTH, json={"symbol": "EURUSD", "condition": "sideways", "price": 1}).status_code == 422
    alert = client.post("/alerts", headers=AUTH, json={"symbol": "EURUSD", "condition": "below", "price": 1.08}).json()
    assert client.delete(f"/alerts/{alert['id']}", headers=AUTH).status_code == 204
    assert client.delete(f"/alerts/{alert['id']}", headers=AUTH).status_code == 404
    assert client.patch("/alerts/999", headers=AUTH, json={"enabled": False}).status_code == 404


def test_alerts_belong_to_the_account(client, mt5):
    client.post("/alerts", headers=AUTH, json={"symbol": "EURUSD", "condition": "above", "price": 1.2})
    mt5.account = mt5.account._replace(login=777)
    assert client.get("/alerts", headers=AUTH).json() == []


def test_alert_symbol_is_added_to_market_watch(client, mt5):
    selected = []
    mt5.symbol_select = lambda name, enable: selected.append((name, enable)) or True
    client.post("/alerts", headers=AUTH, json={"symbol": "GBPUSD", "condition": "above", "price": 1.3})
    assert selected == [("GBPUSD", True)]


# -- notification list -------------------------------------------------------------------------


def test_read_and_clear(client, app, mt5):
    check(app)
    mt5.deal_list = [deal(40), deal(41), deal(42)]
    check(app)
    body = client.get("/notifications?limit=2", headers=AUTH).json()
    assert body["unread"] == 3 and len(body["items"]) == 2
    newest = body["items"][0]["id"]
    assert client.post("/notifications/read", headers=AUTH, json={"ids": [newest]}).status_code == 204
    assert client.get("/notifications", headers=AUTH).json()["unread"] == 2
    client.post("/notifications/read", headers=AUTH)
    assert client.get("/notifications", headers=AUTH).json()["unread"] == 0
    assert client.delete("/notifications", headers=AUTH).status_code == 204
    assert client.get("/notifications", headers=AUTH).json() == {"unread": 0, "items": []}


def test_stream_delivers_notifications(client, app, mt5):
    check(app)
    with client.websocket_connect("/stream") as ws:
        ws.send_json({"type": "auth", "token": TOKEN})
        ws.receive_json()  # the stream is running: the listener is registered
        mt5.deal_list = [deal(50)]
        check(app)
        for _ in range(50):
            msg = ws.receive_json()
            if msg["type"] == "notification":
                assert msg["data"]["title"] == "Position opened"
                assert msg["data"]["symbol"] == "EURUSD"
                break
        else:
            pytest.fail("no notification on the stream")


def test_store_survives_a_restart(tmp_path):
    path = tmp_path / "notifications.json"
    store = Store(path)
    alert = store.add_alert(1, "EURUSD", "bid", "above", 1.1, "")
    store.add_notification(1, "deal", "Position opened", "Buy 0.1 EURUSD at 1.08500")
    again = Store(path)
    assert again.alerts(1)[0]["id"] == alert["id"]
    assert again.notifications(1, 10)[0]["title"] == "Position opened"
    assert again.add_alert(1, "EURUSD", "bid", "below", 1.0, "")["id"] > alert["id"]


def test_notifications_are_capped_per_account(monkeypatch):
    monkeypatch.setattr("gateway.notify.MAX_NOTIFICATIONS", 3)
    store = Store(None)
    for i in range(5):
        store.add_notification(1, "deal", f"n{i}", "")
    store.add_notification(2, "deal", "other account", "")
    assert [n["title"] for n in store.notifications(1, 10)] == ["n4", "n3", "n2"]
    assert len(store.notifications(2, 10)) == 1


@pytest.mark.parametrize(("lots", "text"), [(0.001, "0.001"), (0.015, "0.015"), (0.1, "0.1"), (2.0, "2"), (100.0, "100"), (0.30000000000000004, "0.3")])
def test_small_volumes_are_not_rounded_away(lots, text):
    assert notify._volume(lots) == text
