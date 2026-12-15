"""Remote push through Expo's push service, against a stand-in for the service."""

from __future__ import annotations

import time
from typing import Any

import pytest
from fastapi.testclient import TestClient

from gateway.api import create_app
from gateway.config import Settings
from gateway.notify import Store
from gateway.push import RECEIPT_DELAY_S, RECEIPTS_URL, SEND_URL, PushSender, device_id, mask
from gateway.terminal import Terminal

from .fake_mt5 import FakeMT5

TOKEN = "t" * 40
AUTH = {"Authorization": f"Bearer {TOKEN}"}
PHONE = "ExponentPushToken[abcdefghij123456]"
OTHER = "ExponentPushToken[zyxwvutsrq987654]"
LOGIN = 5_000_001


class FakeExpo:
    """Records requests and answers like Expo's push API."""

    def __init__(self) -> None:
        self.requests: list[tuple[str, Any, dict[str, str]]] = []
        self.statuses: list[int] = []  # forced HTTP statuses for the next send requests
        self.ticket_errors: dict[str, str] = {}  # token → details.error
        self.receipt_errors: dict[str, str] = {}  # ticket id → details.error

    def __call__(self, url: str, payload: Any, headers: dict[str, str]) -> tuple[int, Any]:
        self.requests.append((url, payload, headers))
        if url == SEND_URL:
            if self.statuses:
                status = self.statuses.pop(0)
                if status != 200:
                    return status, {"errors": [{"code": "TOO_MANY_REQUESTS", "message": "slow down"}]} if status == 429 else None
            tickets = []
            for message in payload:
                error = self.ticket_errors.get(message["to"])
                if error:
                    tickets.append({"status": "error", "message": "nope", "details": {"error": error}})
                else:
                    tickets.append({"status": "ok", "id": f"r-{message['to'][-7:-1]}"})
            return 200, {"data": tickets}
        if url == RECEIPTS_URL:
            data = {}
            for ticket_id in payload["ids"]:
                error = self.receipt_errors.get(ticket_id)
                data[ticket_id] = {"status": "error", "details": {"error": error}} if error else {"status": "ok"}
            return 200, {"data": data}
        return 404, None

    def sent(self) -> list[dict[str, Any]]:
        return [m for url, payload, _ in self.requests if url == SEND_URL for m in payload]


@pytest.fixture
def expo():
    return FakeExpo()


@pytest.fixture
def store():
    return Store(None)


def sender(store, expo, **kw) -> PushSender:
    clock = kw.pop("clock", lambda: 1000.0)
    return PushSender(store, post=expo, clock=clock, sleep=lambda s: None, **kw)


def item(kind="deal", **extra) -> dict[str, Any]:
    base = {"id": 7, "login": LOGIN, "kind": kind, "title": "Position closed", "body": "Sell 0.05 EURUSD at 1.08323 · result -1.55 USD",
            "symbol": "EURUSD"}
    return {**base, **extra}


ALL_KINDS = {"priceAlerts": True, "trades": True, "orders": True, "balance": True}


def test_sends_full_details_to_the_accounts_phones(store, expo):
    store.register_device(PHONE, LOGIN, ALL_KINDS)
    store.register_device(OTHER, LOGIN + 1, ALL_KINDS)  # another account's phone
    sender(store, expo).send(item())
    [message] = expo.sent()
    assert message == {
        "to": PHONE,
        "title": "Position closed",
        "body": "Sell 0.05 EURUSD at 1.08323 · result -1.55 USD",
        "data": {"id": 7, "kind": "deal", "symbol": "EURUSD"},
        "sound": "default",
        "priority": "high",
        "channelId": "trading",
    }


def test_generic_content_keeps_trade_details_off_the_push_service(store, expo):
    store.register_device(PHONE, LOGIN, ALL_KINDS)
    sender(store, expo, content="generic").send(item())
    [message] = expo.sent()
    assert (message["title"], message["body"]) == ("Trade", "Open the app for details.")
    assert message["data"] == {"id": 7, "kind": "deal"}
    assert "EURUSD" not in str(message)


def test_each_phone_chooses_kinds(store, expo):
    store.register_device(PHONE, LOGIN, {**ALL_KINDS, "trades": False})
    store.register_device(OTHER, LOGIN, ALL_KINDS)
    push = sender(store, expo)
    push.send(item("deal"))
    push.send(item("price_alert", title="Price alert: EURUSD"))
    assert [(m["to"], m["data"]["kind"]) for m in expo.sent()] == [(OTHER, "deal"), (PHONE, "price_alert"), (OTHER, "price_alert")]


def test_a_token_follows_the_account_it_last_registered_for(store, expo):
    store.register_device(PHONE, LOGIN, ALL_KINDS)
    store.register_device(PHONE, LOGIN + 1, ALL_KINDS)
    assert store.devices(LOGIN) == []
    assert [d["token"] for d in store.devices(LOGIN + 1)] == [PHONE]


def test_batches_at_most_100_messages(store, expo):
    for i in range(205):
        store.register_device(f"ExponentPushToken[phone{i:08d}]", LOGIN, ALL_KINDS)
    tickets = sender(store, expo).send(item())
    sizes = [len(payload) for url, payload, _ in expo.requests if url == SEND_URL]
    assert sizes == [100, 100, 5] and len(tickets) == 205


def test_forgets_phones_the_service_reports_gone(store, expo):
    store.register_device(PHONE, LOGIN, ALL_KINDS)
    store.register_device(OTHER, LOGIN, ALL_KINDS)
    expo.ticket_errors[PHONE] = "DeviceNotRegistered"
    sender(store, expo).send(item())
    assert [d["token"] for d in store.devices(LOGIN)] == [OTHER]


def test_receipts_are_checked_after_the_delay(store, expo):
    now = [1000.0]
    store.register_device(PHONE, LOGIN, ALL_KINDS)
    store.register_device(OTHER, LOGIN, ALL_KINDS)
    push = sender(store, expo, clock=lambda: now[0])
    push.send(item())
    push.check_receipts()
    assert not [r for r in expo.requests if r[0] == RECEIPTS_URL]  # too early
    expo.receipt_errors[f"r-{OTHER[-7:-1]}"] = "DeviceNotRegistered"
    now[0] += RECEIPT_DELAY_S
    push.check_receipts()
    [(_, payload, _)] = [r for r in expo.requests if r[0] == RECEIPTS_URL]
    assert sorted(payload["ids"]) == sorted([f"r-{PHONE[-7:-1]}", f"r-{OTHER[-7:-1]}"])
    assert [d["token"] for d in store.devices(LOGIN)] == [PHONE]
    push.check_receipts()
    assert len([r for r in expo.requests if r[0] == RECEIPTS_URL]) == 1  # each ticket asked about once


def test_retries_when_busy_or_unreachable_then_gives_up(store, expo):
    store.register_device(PHONE, LOGIN, ALL_KINDS)
    expo.statuses = [429, 0]
    assert len(sender(store, expo).send(item())) == 1  # third try succeeds
    expo.requests.clear()
    expo.statuses = [503, 503, 503]
    assert sender(store, expo).send(item()) == []
    assert len(expo.requests) == 3


def test_access_token_is_sent_when_configured(store, expo):
    store.register_device(PHONE, LOGIN, ALL_KINDS)
    sender(store, expo, access_token="secret-token").send(item())
    assert expo.requests[0][2]["authorization"] == "Bearer secret-token"
    expo.requests.clear()
    sender(store, expo).send(item())
    assert "authorization" not in expo.requests[0][2]


def test_mask_hides_most_of_the_token():
    assert mask(PHONE) == "…123456"
    assert "abcdefghij" not in mask(PHONE)


# -- API ----------------------------------------------------------------------------------------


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


def test_register_list_and_remove_a_phone(client, mt5):
    kinds = {"priceAlerts": True, "trades": False, "orders": True, "balance": True}
    assert client.post("/push/devices", headers=AUTH, json={"token": PHONE, "kinds": kinds}).status_code == 204
    listed = client.get("/push/devices", headers=AUTH).json()
    assert listed["enabled"] is True and listed["content"] == "full"
    assert listed["devices"] == [{"id": device_id(PHONE), "token": "…123456", "kinds": kinds,
                                  "registered": listed["devices"][0]["registered"]}]
    assert client.post("/push/devices/remove", headers=AUTH, json={"token": PHONE}).status_code == 204
    assert client.get("/push/devices", headers=AUTH).json()["devices"] == []


def test_rejects_what_is_not_an_expo_push_token(client):
    for bad in ["", "hello", "ExponentPushToken[]", "ExponentPushToken[abc def ghij]", "fcm:abcdefghijkl"]:
        assert client.post("/push/devices", headers=AUTH, json={"token": bad}).status_code == 422, bad


def test_push_routes_need_the_gateway_token(client):
    assert client.get("/push/devices").status_code == 401
    assert client.post("/push/devices", json={"token": PHONE}).status_code == 401
    assert client.post("/push/test", json={"token": PHONE}).status_code == 401


def test_new_notifications_are_queued_for_push(app, client, mt5, monkeypatch):
    queued = []
    monkeypatch.setattr(app.state.push, "send", lambda it: queued.append(it))
    client.post("/push/devices", headers=AUTH, json={"token": PHONE})
    app.state.monitor.check()  # baseline
    client.post("/alerts", headers=AUTH, json={"symbol": "EURUSD", "condition": "above", "price": 0.5})
    app.state.monitor.check()
    for _ in range(100):  # the sender thread picks it up
        if queued:
            break
        time.sleep(0.02)
    [it] = queued
    assert it["kind"] == "price_alert" and it["login"] == mt5.account.login


def test_test_push_reports_the_ticket(app, client, monkeypatch):
    expo = FakeExpo()
    monkeypatch.setattr(app.state.push, "_post", expo)
    assert client.post("/push/test", headers=AUTH, json={"token": PHONE}).json()["status"] == "ok"
    expo.ticket_errors[PHONE] = "DeviceNotRegistered"
    assert client.post("/push/test", headers=AUTH, json={"token": PHONE}).json()["details"]["error"] == "DeviceNotRegistered"


def test_push_can_be_switched_off(mt5, tmp_path):
    settings = Settings(api_token=TOKEN, monitor_interval_s=0, data_dir=tmp_path, push_enabled=False)
    with TestClient(create_app(Terminal(mt5, clock=lambda: 1_700_000_000.0), settings)) as c:
        assert c.get("/push/devices", headers=AUTH).json()["enabled"] is False
        assert c.post("/push/test", headers=AUTH, json={"token": PHONE}).status_code == 409


def test_push_settings_from_the_environment():
    base = {"GATEWAY_API_TOKEN": TOKEN}
    s = Settings.from_env(base)
    assert (s.push_enabled, s.push_content, s.expo_access_token) == (True, "full", None)
    s = Settings.from_env({**base, "GATEWAY_PUSH": "off", "GATEWAY_PUSH_CONTENT": "Generic", "EXPO_ACCESS_TOKEN": "x"})
    assert (s.push_enabled, s.push_content, s.expo_access_token) == (False, "generic", "x")
    with pytest.raises(ValueError):
        Settings.from_env({**base, "GATEWAY_PUSH_CONTENT": "everything"})
