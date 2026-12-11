"""Opt-in check against Expo's real push API: PUSH_LIVE_TEST=1.

Sends one test message to a well-formed token that no phone owns. Expo should accept the request
and refuse that message as not registered: proof the request format and error handling match the
real service. Nothing reaches a phone and no account data is sent.
"""

from __future__ import annotations

import os

import pytest

from gateway.notify import Store
from gateway.push import PushSender

pytestmark = pytest.mark.skipif(os.environ.get("PUSH_LIVE_TEST") != "1", reason="set PUSH_LIVE_TEST=1 to call Expo's push API")

UNKNOWN = "ExponentPushToken[NoPhoneHasThisToken123]"


def test_expo_refuses_an_unknown_token():
    ticket = PushSender(Store(None)).send_test(UNKNOWN)
    assert ticket.get("status") == "error", ticket
    assert ticket.get("details", {}).get("error") == "DeviceNotRegistered", ticket


def test_unknown_token_is_forgotten():
    store = Store(None)
    store.register_device(UNKNOWN, 1, {"priceAlerts": True, "trades": True, "orders": True, "balance": True})
    PushSender(store).send({"id": 1, "login": 1, "kind": "deal", "title": "Test", "body": "Live check"})
    assert store.devices(1) == []
