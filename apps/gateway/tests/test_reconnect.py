"""Re-attaching to the terminal after the link to it breaks (e.g. the terminal updated and restarted)."""

import time

import pytest
from fastapi.testclient import TestClient

from gateway.api import create_app
from gateway.config import Settings
from gateway.terminal import RECONNECT_INTERVAL_S, Terminal, TerminalError

from .fake_mt5 import FakeMT5

TOKEN = "t" * 40
AUTH = {"Authorization": f"Bearer {TOKEN}"}


class Clock:
    def __init__(self) -> None:
        self.now = 1_700_000_000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def mt5():
    return FakeMT5()


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def terminal(mt5, clock):
    return Terminal(mt5, path="C:/MT5/terminal64.exe", clock=clock)


def test_lost_link_is_restored(mt5, terminal):
    mt5.lose_link()
    assert terminal.status()["terminal"] is None

    assert terminal.reconnect_if_lost() is True
    assert mt5.shutdown_calls == 1
    assert mt5.initialize_calls == 1
    assert mt5.initialized_with == {"path": "C:/MT5/terminal64.exe"}
    assert terminal.status()["connected"] is True
    assert terminal.reconnects == 1


def test_nothing_happens_while_the_terminal_answers(mt5, terminal):
    assert terminal.reconnect_if_lost() is False
    assert mt5.shutdown_calls == mt5.initialize_calls == 0


def test_other_failures_are_not_treated_as_a_lost_link(mt5, terminal):
    # The terminal answers but is not connected to the broker: re-attaching would not help.
    mt5.connected = False
    assert terminal.reconnect_if_lost() is False
    # No answer, but for a reason that is not the IPC link.
    mt5.link_lost = True
    mt5.fail(-1, "Generic fail")
    assert terminal.reconnect_if_lost() is False
    assert mt5.initialize_calls == 0


@pytest.mark.parametrize("code", [-10001, -10002, -10003, -10004, -10005])
def test_every_link_error_code_triggers_a_reconnect(mt5, terminal, code):
    mt5.lose_link(code, "IPC")
    assert terminal.reconnect_if_lost() is True


def test_attempts_are_spaced_while_the_terminal_stays_down(mt5, terminal, clock):
    mt5.lose_link()
    mt5.relink_ok = False
    assert terminal.reconnect_if_lost() is False
    assert terminal.reconnect_if_lost() is False  # too soon: not tried again
    assert mt5.initialize_calls == 1

    clock.now += RECONNECT_INTERVAL_S
    mt5.relink_ok = True
    assert terminal.reconnect_if_lost() is True
    assert mt5.initialize_calls == 2


def test_a_request_that_hits_the_lost_link_fails_and_the_next_one_works(mt5, terminal):
    mt5.lose_link()
    with pytest.raises(TerminalError) as failed:
        terminal.account()
    assert failed.value.code == -10001
    assert terminal.account()["login"] == 12345


def test_an_order_whose_answer_was_lost_is_not_sent_again(mt5, terminal):
    request = terminal.order_request(symbol="EURUSD", order_type="buy", volume=0.1)
    mt5.lose_link_on_send = True
    with pytest.raises(TerminalError) as failed:
        terminal.send(request)
    assert failed.value.code == -10002
    assert mt5.send_attempts == 1  # it may have reached the trade server: never repeated
    assert terminal.status()["connected"] is True  # but the link is back for the next request


def test_the_background_loop_restores_the_link_without_any_request(mt5):
    settings = Settings(api_token=TOKEN, quote_interval_s=0.01, monitor_interval_s=0.01)
    app = create_app(Terminal(mt5, clock=lambda: 1_700_000_000.0), settings)
    with TestClient(app) as client:
        mt5.lose_link()
        deadline = time.monotonic() + 5
        while mt5.link_lost and time.monotonic() < deadline:
            time.sleep(0.02)
        assert not mt5.link_lost
        assert client.get("/account", headers=AUTH).status_code == 200


@pytest.mark.parametrize(("method", "path", "body"), [
    ("POST", "/positions/42/close", {}),
    ("POST", "/positions/42/close", {"request_id": "close-0001"}),
    ("PATCH", "/positions/42", {"sl": 1.07}),
    ("DELETE", "/orders/99", None),
    ("GET", "/symbols/EURUSD", None),
    ("GET", "/symbols/EURUSD/tick", None),
])
def test_without_the_terminal_nothing_is_called_not_found(mt5, monkeypatch, method, path, body):
    """A lost link looks like an empty answer; saying "position not found" would mean it is closed."""
    for name in ("positions_get", "orders_get", "symbol_info", "symbol_info_tick"):
        monkeypatch.setattr(mt5, name, lambda *a, **k: mt5.fail(-10004, "No IPC connection"))
    settings = Settings(api_token=TOKEN, monitor_interval_s=0, push_enabled=False)
    with TestClient(create_app(Terminal(mt5, clock=lambda: 1_700_000_000.0), settings)) as client:
        res = client.request(method, path, headers=AUTH, **({} if body is None else {"json": body}))
    assert res.status_code == 502
    assert (res.json()["error"], res.json()["code"]) == ("terminal", -10004)
    assert mt5.send_attempts == 0


def test_without_the_trade_server_a_missing_position_is_not_gone(mt5):
    settings = Settings(api_token=TOKEN, monitor_interval_s=0, push_enabled=False)
    with TestClient(create_app(Terminal(mt5, clock=lambda: 1_700_000_000.0), settings)) as client:
        assert client.post("/positions/42/close", headers=AUTH).status_code == 404  # connected: it really is gone
        mt5.connected = False
        res = client.post("/positions/42/close", headers=AUTH)
    assert res.status_code == 502 and res.json()["code"] == 10031
