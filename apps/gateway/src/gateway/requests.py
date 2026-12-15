"""Makes sending an order safe to repeat.

A phone can lose the answer to an order that did reach the trade server. If the trader then taps
Buy again, the order must not be sent twice. The app gives each order it sends a ``request_id``
and repeats that id when it tries again; the gateway sends an id to the trade server only once and
answers a repeat with the first outcome.

Outcomes are kept in memory. The id is also written on the MT5 order as its magic number, so an
order is still recognised after a gateway restart, or when MT5 itself lost the answer.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any

from .terminal import Terminal, TradeUnconfirmed
from .trading import InvalidOrder

REQUEST_ID_PATTERN = r"^[A-Za-z0-9_-]{8,64}$"
KEEP_S = 24 * 3600
MAX_ENTRIES = 2000
WAIT_S = 60.0
"""How long a repeat waits for the first attempt, when that is still running."""
SETTLE_S = 30.0
"""After MT5 lost an order's answer: how long the order may still turn up in the terminal."""
LOOK_BACK = timedelta(days=2)

ORDER_STATE_REJECTED = 5
RETCODE_PLACED, RETCODE_DONE = 10008, 10009


def magic_for(request_id: str) -> int:
    """A number for MT5's ``magic`` field: 52 bits, so it survives JSON in JavaScript unchanged."""
    return (int.from_bytes(hashlib.sha256(request_id.encode()).digest()[:8], "big") >> 12) or 1


@dataclass
class _Entry:
    fingerprint: str
    created: float
    state: str = "pending"  # pending | done | refused | unconfirmed
    result: dict[str, Any] | None = None
    error: Exception | None = None
    settled: float = 0.0
    finished: threading.Event = field(default_factory=threading.Event)


class TradeRequests:
    def __init__(self, terminal: Terminal, clock: Callable[[], float] = time.monotonic):
        self._terminal = terminal
        self._clock = clock
        self._lock = threading.Lock()
        self._entries: dict[str, _Entry] = {}

    def submit(
        self, request_id: str | None, body: dict[str, Any], build: Callable[[], dict[str, Any]]
    ) -> dict[str, Any]:
        """Send the order ``build`` returns, unless this id was already sent: then return that outcome.

        A repeat's result has ``duplicate: True``. An attempt that was refused, or that failed before
        anything was sent, does not count: the same id may then be tried again.
        """
        if request_id is None:
            return self._terminal.send(build())
        fingerprint = json.dumps(body, sort_keys=True)
        with self._lock:
            self._prune()
            entry = self._entries.get(request_id)
            if entry is not None and entry.fingerprint != fingerprint:
                raise InvalidOrder("this request id was already used for a different order")
            mine = entry is None or entry.state == "refused"
            if mine:
                entry = self._entries[request_id] = _Entry(fingerprint, self._clock())
        assert entry is not None
        if mine:
            return self._attempt(entry, request_id, build)

        if not entry.finished.wait(WAIT_S):
            raise TradeUnconfirmed(0, "the first attempt at this order is still running")
        if entry.state == "unconfirmed":
            self._resolve(entry, request_id)
        if entry.state == "done":
            return {**entry.result, "duplicate": True}  # type: ignore[dict-item]
        if entry.state == "refused" and entry.error is None:  # it never reached the trade server
            return self.submit(request_id, body, build)
        assert entry.error is not None
        raise entry.error

    def outcome(self, request_id: str) -> tuple[str, dict[str, Any] | None, Exception | None]:
        """What became of an id: (state, result, error). The state is ``unknown`` for one never seen."""
        with self._lock:
            entry = self._entries.get(request_id)
        if entry is None:
            found = self._find(magic_for(request_id))
            return ("done", found, None) if found else ("unknown", None, None)
        if entry.state == "unconfirmed":
            self._resolve(entry, request_id)
        if entry.state == "refused" and entry.error is None:
            return "unknown", None, None
        return entry.state, entry.result, entry.error

    # -- internals --------------------------------------------------------------------------

    def _attempt(self, entry: _Entry, request_id: str, build: Callable[[], dict[str, Any]]) -> dict[str, Any]:
        magic = magic_for(request_id)
        try:
            found = self._find(magic)  # sent before this gateway process started?
        except Exception as exc:
            # Not knowing is not a refusal: forget the attempt, so the next one looks again.
            with self._lock:
                self._entries.pop(request_id, None)
            entry.state, entry.error = "refused", exc
            entry.finished.set()
            raise
        try:
            entry.result = found or self._terminal.send({**build(), "magic": magic})
            entry.state = "done"
            return {**found, "duplicate": True} if found else entry.result
        except TradeUnconfirmed as exc:
            entry.state, entry.error, entry.settled = "unconfirmed", exc, self._clock() + SETTLE_S
            raise
        except Exception as exc:  # refused, or failed before anything was sent
            entry.state, entry.error = "refused", exc
            raise
        finally:
            entry.finished.set()

    def _resolve(self, entry: _Entry, request_id: str) -> None:
        """MT5 gave no answer: see whether the order turned up in the terminal after all."""
        found = self._find(magic_for(request_id))
        with self._lock:
            if entry.state != "unconfirmed":
                return
            if found:
                entry.state, entry.result, entry.error = "done", found, None
            elif self._clock() >= entry.settled and self._terminal.status()["connected"]:
                entry.state, entry.error = "refused", None

    def _find(self, magic: int) -> dict[str, Any] | None:
        """The order or deal carrying this magic number, shaped like an ``order_send`` result."""
        now = self._terminal.now()
        period = (now - LOOK_BACK, now + timedelta(days=1))
        # A position passes its magic on to the deal that closes it (a stop loss, for example), so the
        # deal this request made is the earliest one.
        deals = [d for d in self._terminal.history_deals(*period) if d.get("magic") == magic]
        if deals:
            first = min(deals, key=lambda d: d["ticket"])
            fills = [d for d in deals if d["order"] == first["order"]]
            volume = sum(d["volume"] for d in fills)
            price = sum(d["price"] * d["volume"] for d in fills) / volume if volume else first["price"]
            return self._result(RETCODE_DONE, first["order"], first["ticket"], round(volume, 8), price)
        placed = [o for o in self._terminal.orders() if o.get("magic") == magic]
        if not placed:
            placed = [
                o for o in self._terminal.history_orders(*period)
                if o.get("magic") == magic and o.get("state") != ORDER_STATE_REJECTED
            ]
        if placed:
            order = placed[0]
            return self._result(RETCODE_PLACED, order["ticket"], 0, order.get("volume_initial", 0.0), order["price_open"])
        return None

    @staticmethod
    def _result(retcode: int, order: int, deal: int, volume: float, price: float) -> dict[str, Any]:
        return {"retcode": retcode, "order": order, "deal": deal, "volume": volume, "price": price,
                "bid": 0.0, "ask": 0.0, "comment": "found in the terminal"}

    def _prune(self) -> None:
        oldest = self._clock() - KEEP_S
        for key in [k for k, e in self._entries.items() if e.created < oldest and e.finished.is_set()]:
            del self._entries[key]
        while len(self._entries) >= MAX_ENTRIES:
            key = next((k for k, e in self._entries.items() if e.finished.is_set()), None)
            if key is None:
                return
            del self._entries[key]


__all__ = ["REQUEST_ID_PATTERN", "TradeRequests", "TradeUnconfirmed", "magic_for"]
