"""Remote push: forwards notifications to registered phones through Expo's push service.

Expo hands each message to Firebase Cloud Messaging (Android) or Apple's push service (iOS), so a
phone is told even when the app is closed. Phones register their Expo push token with the gateway;
a token belongs to one trading account at a time (the one the phone last registered for).

Sending runs on its own thread, so a slow or unreachable push service never delays the checks
that find alerts and trade events. Push tickets that Expo accepts are checked again after
RECEIPT_DELAY_S; tokens Expo reports as no longer registered are forgotten.
"""

from __future__ import annotations

import hashlib

import json
import logging
import queue
import random
import threading
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from typing import Any

from .notify import Store

log = logging.getLogger(__name__)

SEND_URL = "https://exp.host/--/api/v2/push/send"
RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts"
MAX_MESSAGES_PER_REQUEST = 100
MAX_RECEIPTS_PER_REQUEST = 1000
RECEIPT_DELAY_S = 15 * 60
"""Expo's advice: check receipts about 15 minutes after sending; it keeps them for 24 hours."""
RECEIPT_MAX_AGE_S = 23 * 3600
SEND_TRIES = 3
HTTP_TIMEOUT_S = 15
CHANNEL_ID = "trading"
"""The Android notification channel the app creates."""

TOKEN_PATTERN = r"^Expo(nent)?PushToken\[[A-Za-z0-9_\-:.]{8,}\]$"

PREF_FOR_KIND = {"price_alert": "priceAlerts", "deal": "trades", "order": "orders", "balance": "balance"}
"""Notification kind → the phone's setting that lets it through."""
GENERIC_TITLES = {"price_alert": "Price alert", "deal": "Trade", "order": "Pending order", "balance": "Balance"}

Post = Callable[[str, Any, dict[str, str]], tuple[int, Any]]
"""(url, JSON body, headers) → (HTTP status, parsed JSON or None). Status 0 means no connection."""


def http_post(url: str, payload: Any, headers: dict[str, str]) -> tuple[int, Any]:
    request = urllib.request.Request(url, data=json.dumps(payload).encode(), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=HTTP_TIMEOUT_S) as response:
            return response.status, json.loads(response.read() or b"null")
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, json.loads(exc.read() or b"null")
        except ValueError:
            return exc.code, None
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
        log.warning("push service unreachable: %s", exc)
        return 0, None


def device_id(token: str) -> str:
    """Stable, non-reversible id of a push token, so a phone can be named (and removed) without its token."""
    return hashlib.sha256(token.encode()).hexdigest()[:16]


def mask(token: str) -> str:
    """Enough of a push token to tell phones apart in logs and lists, not enough to use it."""
    inner = token[token.find("[") + 1 : -1] if "[" in token else token
    return f"…{inner[-6:]}" if len(inner) > 6 else "…"


class PushSender:
    def __init__(
        self,
        store: Store,
        *,
        content: str = "full",
        access_token: str | None = None,
        post: Post = http_post,
        clock: Callable[[], float] = time.time,
        sleep: Callable[[float], None] = time.sleep,
    ):
        self.store = store
        if content not in ("full", "generic"):
            raise ValueError("content must be 'full' or 'generic'")
        self.content = content
        self._access_token = access_token
        self._post = post
        self._clock = clock
        self._sleep = sleep
        self._queue: queue.Queue[dict[str, Any] | None] = queue.Queue()
        self._receipts: list[tuple[float, str, str]] = []  # (sent at, ticket id, token)
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    # -- running ----------------------------------------------------------------------------

    def enqueue(self, item: dict[str, Any]) -> None:
        """Called by the monitor for every new notification; returns at once."""
        self._queue.put(item)

    def start(self) -> None:
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="push-sender", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._queue.put(None)  # wakes the thread
        if self._thread:
            self._thread.join(timeout=5)
            self._thread = None

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                item = self._queue.get(timeout=30)
            except queue.Empty:
                item = None
            if self._stop.is_set():
                break
            try:
                if item is not None:
                    self.send(item)
                self.check_receipts()
            except Exception:  # keep sending whatever one message did
                log.exception("push sending failed")

    # -- messages ---------------------------------------------------------------------------

    def message(self, item: dict[str, Any], token: str) -> dict[str, Any]:
        kind = str(item.get("kind", ""))
        data: dict[str, Any] = {"id": item.get("id"), "kind": kind}
        if self.content == "full":
            title, body = str(item.get("title", "")), str(item.get("body", ""))
            if item.get("symbol"):
                data["symbol"] = item["symbol"]
        else:
            title, body = GENERIC_TITLES.get(kind, "Trading notification"), "Open the app for details."
        return {
            "to": token,
            "title": title,
            "body": body,
            "data": data,
            "sound": "default",
            "priority": "high",  # normal priority may wait until a sleeping phone wakes
            "channelId": CHANNEL_ID,
        }

    def recipients(self, item: dict[str, Any]) -> list[str]:
        pref = PREF_FOR_KIND.get(str(item.get("kind", "")))
        return [d["token"] for d in self.store.devices(int(item["login"])) if pref is None or d["kinds"].get(pref, True)]

    def send(self, item: dict[str, Any]) -> list[dict[str, Any]]:
        """Push one notification to the account's phones. Returns Expo's tickets, in order."""
        messages = [self.message(item, token) for token in self.recipients(item)]
        tickets: list[dict[str, Any]] = []
        for start in range(0, len(messages), MAX_MESSAGES_PER_REQUEST):
            tickets += self._send_batch(messages[start : start + MAX_MESSAGES_PER_REQUEST])
        return tickets

    def send_test(self, token: str) -> dict[str, Any]:
        """A test message to one phone; returns Expo's ticket so problems show at once."""
        message = {
            "to": token,
            "title": "Test notification",
            "body": "Remote notifications from your gateway reach this phone.",
            "data": {"kind": "test"},
            "sound": "default",
            "priority": "high",
            "channelId": CHANNEL_ID,
        }
        tickets = self._send_batch([message])
        return tickets[0] if tickets else {"status": "error", "message": "The push service could not be reached."}

    def _headers(self) -> dict[str, str]:
        headers = {"accept": "application/json", "content-type": "application/json"}
        if self._access_token:
            headers["authorization"] = f"Bearer {self._access_token}"
        return headers

    def _send_batch(self, messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
        if not messages:
            return []
        for attempt in range(SEND_TRIES):
            status, body = self._post(SEND_URL, messages, self._headers())
            if status == 200 and isinstance(body, dict) and isinstance(body.get("data"), list):
                tickets = body["data"]
                self._handle_tickets(messages, tickets)
                return tickets
            if status in (0, 429) or status >= 500:
                if attempt + 1 < SEND_TRIES:
                    self._sleep(2**attempt + random.random())  # back off, with jitter
                    continue
            log.warning("push request refused (HTTP %s): %s", status, _errors(body))
            return []
        return []

    def _handle_tickets(self, messages: list[dict[str, Any]], tickets: list[dict[str, Any]]) -> None:
        gone: set[str] = set()
        now = self._clock()
        for message, ticket in zip(messages, tickets):
            token = message["to"]
            if ticket.get("status") == "ok" and ticket.get("id"):
                with self._lock:
                    self._receipts.append((now, str(ticket["id"]), token))
            elif _detail(ticket) == "DeviceNotRegistered":
                gone.add(token)
            else:
                log.warning("push to %s refused: %s %s", mask(token), _detail(ticket), ticket.get("message", ""))
        if gone:
            self.store.remove_devices(gone)

    # -- receipts ---------------------------------------------------------------------------

    def check_receipts(self) -> None:
        """Ask about tickets older than RECEIPT_DELAY_S; forget phones that are gone."""
        now = self._clock()
        with self._lock:
            due = [r for r in self._receipts if now - r[0] >= RECEIPT_DELAY_S]
            self._receipts = [r for r in self._receipts if now - r[0] < RECEIPT_DELAY_S]
        due = [r for r in due if now - r[0] < RECEIPT_MAX_AGE_S]
        gone: set[str] = set()
        for start in range(0, len(due), MAX_RECEIPTS_PER_REQUEST):
            chunk = due[start : start + MAX_RECEIPTS_PER_REQUEST]
            status, body = self._post(RECEIPTS_URL, {"ids": [r[1] for r in chunk]}, self._headers())
            if status != 200 or not isinstance(body, dict) or not isinstance(body.get("data"), dict):
                log.warning("push receipts unavailable (HTTP %s): %s", status, _errors(body))
                continue
            for _, ticket_id, token in chunk:
                receipt = body["data"].get(ticket_id)
                if not receipt or receipt.get("status") != "error":
                    continue
                if _detail(receipt) == "DeviceNotRegistered":
                    gone.add(token)
                else:
                    log.warning("push to %s failed: %s %s", mask(token), _detail(receipt), receipt.get("message", ""))
        if gone:
            self.store.remove_devices(gone)


def _detail(ticket: dict[str, Any]) -> str | None:
    details = ticket.get("details")
    return details.get("error") if isinstance(details, dict) else None


def _errors(body: Any) -> str:
    if isinstance(body, dict) and isinstance(body.get("errors"), list):
        return "; ".join(f"{e.get('code')}: {e.get('message')}" for e in body["errors"] if isinstance(e, dict))
    return "no details"
