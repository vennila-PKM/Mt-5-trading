"""HTTP + WebSocket API used by the mobile app."""

from __future__ import annotations

import asyncio
import hmac
import logging
import re
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any, Literal

from fastapi import Depends, FastAPI, HTTPException, Path as PathParam, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

from .config import Settings
from .notify import Monitor, Store
from .push import TOKEN_PATTERN, PushSender, device_id, mask
from .terminal import NotFound, Terminal, TerminalError, TradeRejected
from .trading import Expiration, InvalidOrder, OrderType
from .requests import REQUEST_ID_PATTERN, TradeRequests, TradeUnconfirmed

MAX_BARS = 5000
MAX_SYMBOLS = 1000
STREAM_AUTH_TIMEOUT_S = 10
WS_UNAUTHORIZED = 4401
FEATURES = ["close_by", "expiration"]
"""What this gateway can do beyond its first version. Apps check this before offering it: an older
gateway ignores fields it does not know, so an expiration sent to it would be lost without a word."""


class LoginIn(BaseModel):
    login: int = Field(gt=0)
    password: str = Field(min_length=1)
    server: str = Field(min_length=1)


class OrderIn(BaseModel):
    symbol: str = Field(min_length=1)
    type: OrderType
    volume: float = Field(gt=0)
    price: float | None = Field(default=None, gt=0, description="Required for pending orders")
    stoplimit: float | None = Field(default=None, gt=0, description="Required for stop-limit orders")
    sl: float = Field(default=0.0, ge=0)
    tp: float = Field(default=0.0, ge=0)
    deviation: int | None = Field(default=None, ge=0)
    comment: str = Field(default="", max_length=31)
    expiration: Expiration = Field(default="gtc", description="Pending orders only")
    expiration_time: int | None = Field(default=None, gt=0, description="For specified and specified_day: seconds, trade server's clock")
    request_id: str | None = Field(
        default=None, pattern=REQUEST_ID_PATTERN, description="Chosen by the app; repeating it never sends the order twice"
    )


class StopsIn(BaseModel):
    sl: float = Field(default=0.0, ge=0)
    tp: float = Field(default=0.0, ge=0)


class CloseIn(BaseModel):
    volume: float | None = Field(default=None, gt=0, description="Omit to close the whole position")
    deviation: int | None = Field(default=None, ge=0, description="Maximum slippage in points; omit for the gateway default")
    request_id: str | None = Field(
        default=None, pattern=REQUEST_ID_PATTERN, description="Chosen by the app; repeating it never sends the order twice"
    )


class CloseByIn(BaseModel):
    opposite: int = Field(gt=0, description="Ticket of the opposite position")
    request_id: str | None = Field(
        default=None, pattern=REQUEST_ID_PATTERN, description="Chosen by the app; repeating it never sends the order twice"
    )


class AlertIn(BaseModel):
    symbol: str = Field(min_length=1)
    field: Literal["bid", "ask"] = "bid"
    condition: Literal["above", "below"]
    price: float = Field(gt=0)
    comment: str = Field(default="", max_length=100)


class AlertPatch(BaseModel):
    field: Literal["bid", "ask"] | None = None
    condition: Literal["above", "below"] | None = None
    price: float | None = Field(default=None, gt=0)
    comment: str | None = Field(default=None, max_length=100)
    enabled: bool | None = None


class PushKinds(BaseModel):
    priceAlerts: bool = True
    trades: bool = True
    orders: bool = True
    balance: bool = True


class DeviceIn(BaseModel):
    token: str = Field(pattern=TOKEN_PATTERN, max_length=200, description="Expo push token of the phone")
    kinds: PushKinds = PushKinds()


class TestPushIn(BaseModel):
    token: str = Field(pattern=TOKEN_PATTERN, max_length=200)


class ReadIn(BaseModel):
    ids: list[int] | None = Field(default=None, description="Omit to mark every notification read")


class ModifyOrderIn(BaseModel):
    price: float = Field(gt=0)
    sl: float = Field(default=0.0, ge=0)
    tp: float = Field(default=0.0, ge=0)
    stoplimit: float | None = Field(default=None, gt=0)
    expiration: Expiration | None = Field(default=None, description="Omit to keep the order's expiration")
    expiration_time: int | None = Field(default=None, gt=0)


Timeframe = Literal[
    "M1", "M2", "M3", "M4", "M5", "M6", "M10", "M12", "M15", "M20", "M30",
    "H1", "H2", "H3", "H4", "H6", "H8", "H12", "D1", "W1", "MN1",
]


def _date_range(date_from: datetime | None, date_to: datetime | None) -> tuple[datetime, datetime]:
    """Default to the last 30 days. Naive datetimes are taken as UTC."""
    end = date_to or datetime.now(timezone.utc)
    start = date_from or end - timedelta(days=30)
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    if start > end:
        raise HTTPException(400, "'from' must be before 'to'")
    return start, end


LOG_TAIL_BYTES = 256 * 1024
_SECRET_PATTERNS = [
    re.compile(r"eyJ[A-Za-z0-9_\-]{20,}[A-Za-z0-9_\-.=]*"),  # JWTs and Cloudflare tunnel tokens
    re.compile(r"(?:Exponent|Expo)PushToken\[[^\]]+\]"),
    re.compile(r"(?i)(bearer\s+)\S+"),
]


def redact(line: str, secrets: list[str]) -> str:
    """Blank out anything in a log line that could be used to act as someone."""
    for secret in secrets:
        line = line.replace(secret, "[redacted]")
    line = _SECRET_PATTERNS[0].sub("[redacted]", line)
    line = _SECRET_PATTERNS[1].sub("[push token]", line)
    return _SECRET_PATTERNS[2].sub(r"\1[redacted]", line)


def create_app(terminal: Terminal, settings: Settings, *, manage_terminal: bool = True) -> FastAPI:
    store = Store(settings.data_dir / "notifications.json" if settings.data_dir else None)
    monitor = Monitor(terminal, store)
    requests = TradeRequests(terminal)
    push = PushSender(store, content=settings.push_content, access_token=settings.expo_access_token)
    if settings.push_enabled:
        monitor.listen(push.enqueue)

    # The API description answers without a token, so it is served only when asked for.
    docs = {} if settings.docs_enabled else {"docs_url": None, "redoc_url": None, "openapi_url": None}

    async def run_monitor() -> None:
        while True:
            try:
                # Restores a broken link to the terminal even while no app is connected, so alerts,
                # trade notifications and push keep working.
                await asyncio.to_thread(terminal.reconnect_if_lost)
                await asyncio.to_thread(monitor.check)
            except Exception:  # keep watching through terminal hiccups
                logging.getLogger(__name__).exception("alert / trade check failed")
            await asyncio.sleep(settings.monitor_interval_s)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if manage_terminal:
            terminal.start()
        watcher = asyncio.create_task(run_monitor()) if settings.monitor_interval_s > 0 else None
        if settings.push_enabled:
            push.start()
        try:
            yield
        finally:
            if watcher:
                watcher.cancel()
            if settings.push_enabled:
                push.stop()
            if manage_terminal:
                terminal.stop()

    app = FastAPI(title="MT5 gateway", version="0.1.0", lifespan=lifespan, **docs)
    started_at_ms = int(time.time() * 1000)
    secrets = [s for s in (settings.api_token, settings.expo_access_token) if s]
    app.state.monitor = monitor
    app.state.requests = requests
    app.state.push = push
    bearer = HTTPBearer(auto_error=False)

    def token_ok(token: str | None) -> bool:
        return bool(token) and hmac.compare_digest(token.encode(), settings.api_token.encode())

    def require_token(creds: HTTPAuthorizationCredentials | None = Depends(bearer)) -> None:
        if creds is None or not token_ok(creds.credentials):
            raise HTTPException(401, "missing or invalid token", headers={"WWW-Authenticate": "Bearer"})

    def error_body(exc: Exception) -> tuple[int, dict[str, Any]] | None:
        """HTTP status and body for the errors the API reports; None for anything else."""
        if isinstance(exc, TradeUnconfirmed):
            return 502, {"error": "trade_unconfirmed", "code": exc.code, "message": exc.message}
        if isinstance(exc, TerminalError):
            auth_failed = exc.code == getattr(terminal.mt5, "RES_E_AUTH_FAILED", -6)
            return 400 if auth_failed else 502, {
                "error": "login_failed" if auth_failed else "terminal", "code": exc.code, "message": exc.message,
            }
        if isinstance(exc, TradeRejected):
            return 422, {"error": "trade_rejected", "stage": exc.stage, "retcode": exc.retcode, "comment": exc.comment}
        if isinstance(exc, NotFound):
            return 404, {"error": "not_found", "message": f"{exc} not found"}
        if isinstance(exc, InvalidOrder):
            return 400, {"error": "invalid_order", "message": str(exc)}
        return None

    @app.exception_handler(TerminalError)
    @app.exception_handler(TradeRejected)
    @app.exception_handler(NotFound)
    @app.exception_handler(InvalidOrder)
    async def _known_error(_: Request, exc: Exception) -> JSONResponse:
        described = error_body(exc)
        assert described is not None
        return JSONResponse(status_code=described[0], content=described[1])

    @app.get("/health")
    def health() -> dict[str, bool]:
        return {"ok": True}

    auth = [Depends(require_token)]

    # -- session / account ------------------------------------------------------------------

    @app.get("/status", dependencies=auth)
    def status() -> dict[str, Any]:
        return {**terminal.status(), "features": FEATURES}

    @app.post("/session/login", dependencies=auth)
    def login(body: LoginIn) -> dict[str, Any]:
        return terminal.login(body.login, body.password, body.server)

    @app.get("/account", dependencies=auth)
    def account() -> dict[str, Any]:
        return terminal.account()

    # -- market data ------------------------------------------------------------------------

    @app.get("/symbols", dependencies=auth)
    def symbols(
        group: str | None = Query(default=None, description='MT5 group filter, e.g. "*USD*"'),
        watched: bool = Query(default=False, description="Only Market Watch symbols, with quote fields"),
        q: str | None = Query(default=None, max_length=64, description="Search name and description"),
        limit: int | None = Query(default=None, ge=1, le=MAX_SYMBOLS),
    ) -> list[dict[str, Any]]:
        return terminal.symbols(group, watched, q, limit)

    @app.get("/symbols/{name}", dependencies=auth)
    def symbol(name: str) -> dict[str, Any]:
        return terminal.symbol(name)

    @app.put("/symbols/{name}/watch", dependencies=auth, status_code=204)
    def watch(name: str) -> None:
        terminal.select_symbol(name, True)

    @app.delete("/symbols/{name}/watch", dependencies=auth, status_code=204)
    def unwatch(name: str) -> None:
        terminal.select_symbol(name, False)

    @app.get("/symbols/{name}/tick", dependencies=auth)
    def tick(name: str) -> dict[str, Any]:
        return terminal.tick(name)

    @app.get("/symbols/{name}/rates", dependencies=auth)
    def rates(
        name: str,
        timeframe: Timeframe = "H1",
        count: int = Query(default=500, ge=1, le=MAX_BARS),
        start: int = Query(default=0, ge=0, description="Bars back from the current one"),
    ) -> list[dict[str, Any]]:
        return terminal.rates(name, timeframe, count, start)

    @app.get("/symbols/{name}/book", dependencies=auth)
    def book(name: str) -> dict[str, Any]:
        """Depth of market. ``available`` is false when the broker publishes none for the symbol."""
        return terminal.market_book(name)

    @app.delete("/symbols/{name}/book", dependencies=auth, status_code=204)
    def release_book(name: str) -> None:
        terminal.release_market_book(name)

    # -- trading ----------------------------------------------------------------------------

    @app.get("/positions", dependencies=auth)
    def positions(symbol: str | None = None) -> list[dict[str, Any]]:
        return terminal.positions(symbol)

    @app.get("/orders", dependencies=auth)
    def orders(symbol: str | None = None) -> list[dict[str, Any]]:
        return terminal.orders(symbol)

    def _order_request(body: OrderIn) -> dict[str, Any]:
        fields = body.model_dump(exclude={"type", "request_id"}, exclude_none=True)
        return terminal.order_request(order_type=body.type, **fields)

    @app.post("/orders/check", dependencies=auth)
    def check_order(body: OrderIn) -> dict[str, Any]:
        """Margin and validity of an order, as the trade server would see it, without placing it.
        ``margin`` is the account's margin after the order, ``margin_added`` the order's share of it, and
        ``margin_order`` what the order needs on its own."""
        return terminal.check_order(_order_request(body))

    @app.post("/orders", dependencies=auth)
    def place_order(body: OrderIn) -> dict[str, Any]:
        """With a ``request_id``, a repeat of an order already sent returns its result and ``duplicate: true``."""
        return requests.submit(body.request_id, {"order": body.model_dump()}, lambda: _order_request(body))

    @app.get("/trade-requests/{request_id}", dependencies=auth)
    def trade_request(request_id: Annotated[str, PathParam(pattern=REQUEST_ID_PATTERN)]) -> dict[str, Any]:
        """What became of an order whose answer was lost. ``state``: ``done`` (with ``result``), ``refused``
        (with ``error``), ``pending``, ``unconfirmed`` (MT5 gave no answer) or ``unknown`` (never sent)."""
        state, result, error = requests.outcome(request_id)
        described = error_body(error) if error else None
        return {"state": state, "result": result, "error": {"status": described[0], **described[1]} if described else None}

    @app.patch("/orders/{ticket}", dependencies=auth)
    def modify_order(ticket: int, body: ModifyOrderIn) -> dict[str, Any]:
        return terminal.send(terminal.modify_order_request(ticket, **body.model_dump()))

    @app.delete("/orders/{ticket}", dependencies=auth)
    def cancel_order(ticket: int) -> dict[str, Any]:
        return terminal.send(terminal.cancel_order_request(ticket))

    @app.patch("/positions/{ticket}", dependencies=auth)
    def modify_position(ticket: int, body: StopsIn) -> dict[str, Any]:
        return terminal.send(terminal.position_stops_request(ticket, body.sl, body.tp))

    @app.post("/positions/{ticket}/close", dependencies=auth)
    def close_position(ticket: int, body: CloseIn | None = None) -> dict[str, Any]:
        body = body or CloseIn()
        return requests.submit(
            body.request_id,
            {"close": ticket, **body.model_dump()},
            lambda: terminal.close_request(ticket, body.volume, body.deviation),
        )

    @app.post("/positions/{ticket}/close-by", dependencies=auth)
    def close_position_by(ticket: int, body: CloseByIn) -> dict[str, Any]:
        """Close a position by an opposite one in the same symbol (hedging accounts)."""
        return requests.submit(
            body.request_id, {"close_by": ticket, **body.model_dump()}, lambda: terminal.close_by_request(ticket, body.opposite)
        )

    # -- history ----------------------------------------------------------------------------

    @app.get("/history/deals", dependencies=auth)
    def history_deals(
        date_from: datetime | None = Query(default=None, alias="from"),
        date_to: datetime | None = Query(default=None, alias="to"),
    ) -> list[dict[str, Any]]:
        return terminal.history_deals(*_date_range(date_from, date_to))

    @app.get("/history/orders", dependencies=auth)
    def history_orders(
        date_from: datetime | None = Query(default=None, alias="from"),
        date_to: datetime | None = Query(default=None, alias="to"),
    ) -> list[dict[str, Any]]:
        return terminal.history_orders(*_date_range(date_from, date_to))

    # -- alerts and notifications -----------------------------------------------------------

    @app.get("/alerts", dependencies=auth)
    def alerts() -> list[dict[str, Any]]:
        return store.alerts(monitor.current_login())

    @app.post("/alerts", dependencies=auth, status_code=201)
    def add_alert(body: AlertIn) -> dict[str, Any]:
        login = monitor.current_login()
        terminal.symbol(body.symbol)  # 404 for an unknown symbol
        terminal.select_symbol(body.symbol, True)  # the terminal only keeps ticks fresh for Market Watch
        return store.add_alert(login, body.symbol, body.field, body.condition, body.price, body.comment)

    @app.patch("/alerts/{alert_id}", dependencies=auth)
    def update_alert(alert_id: int, body: AlertPatch) -> dict[str, Any]:
        alert = store.update_alert(monitor.current_login(), alert_id, **body.model_dump())
        if alert is None:
            raise NotFound(f"alert {alert_id}")
        return alert

    @app.delete("/alerts/{alert_id}", dependencies=auth, status_code=204)
    def delete_alert(alert_id: int) -> None:
        if not store.delete_alert(monitor.current_login(), alert_id):
            raise NotFound(f"alert {alert_id}")

    @app.get("/notifications", dependencies=auth)
    def notifications(limit: int = Query(default=100, ge=1, le=500)) -> dict[str, Any]:
        login = monitor.current_login()
        return {"unread": store.unread(login), "items": store.notifications(login, limit)}

    @app.post("/notifications/read", dependencies=auth, status_code=204)
    def read_notifications(body: ReadIn | None = None) -> None:
        store.mark_read(monitor.current_login(), body.ids if body else None)

    @app.delete("/notifications", dependencies=auth, status_code=204)
    def clear_notifications() -> None:
        store.clear(monitor.current_login())

    # -- remote push ------------------------------------------------------------------------

    @app.get("/push/devices", dependencies=auth)
    def push_devices() -> dict[str, Any]:
        devices = store.devices(monitor.current_login())
        return {
            "enabled": settings.push_enabled,
            "content": settings.push_content,
            "devices": [
                {"id": device_id(d["token"]), "token": mask(d["token"]), "kinds": d["kinds"], "registered": d["registered"]}
                for d in devices
            ],
        }

    @app.post("/push/devices", dependencies=auth, status_code=204)
    def register_push_device(body: DeviceIn) -> None:
        store.register_device(body.token, monitor.current_login(), body.kinds.model_dump())

    # Tokens travel in request bodies, never in paths, so they stay out of access logs.
    @app.post("/push/devices/remove", dependencies=auth, status_code=204)
    def unregister_push_device(body: TestPushIn) -> None:
        store.remove_devices({body.token})

    @app.post("/push/devices/{device}/remove", dependencies=auth, status_code=204)
    def remove_push_device_by_id(device: str) -> None:
        """Remove a phone by the id from GET /push/devices (for the admin panel, which never sees full tokens)."""
        tokens = {d["token"] for d in store.devices(monitor.current_login()) if device_id(d["token"]) == device}
        if not tokens:
            raise NotFound(f"device {device}")
        store.remove_devices(tokens)

    @app.post("/push/test", dependencies=auth)
    def test_push(body: TestPushIn) -> dict[str, Any]:
        if not settings.push_enabled:
            raise HTTPException(status_code=409, detail="Remote push is switched off on the gateway (GATEWAY_PUSH).")
        return push.send_test(body.token)

    # -- admin ------------------------------------------------------------------------------

    @app.get("/admin/overview", dependencies=auth)
    def admin_overview() -> dict[str, Any]:
        """Health of the gateway itself, next to the terminal status (for the admin panel)."""
        login = monitor.current_login()
        return {
            **terminal.status(),
            "gateway": {
                "version": app.version,
                "started_at": started_at_ms,
                "uptime_s": round(time.time() - started_at_ms / 1000),
                "terminal_reconnects": terminal.reconnects,
                "monitor_interval_s": settings.monitor_interval_s,
                "push": {"enabled": settings.push_enabled, "content": settings.push_content,
                         "devices": len(store.devices(login)) if login else 0},
                "alerts_active": sum(1 for a in store.alerts(login) if a["enabled"] and not a["triggered"]) if login else 0,
                "notifications_unread": store.unread(login) if login else 0,
                "logs_available": bool(settings.log_dir and settings.log_dir.is_dir()),
            },
        }

    @app.get("/admin/logs", dependencies=auth)
    def admin_logs(
        source: Literal["gateway", "gateway-launcher", "tunnel", "tunnel-launcher"] = "gateway",
        lines: int = Query(default=200, ge=1, le=1000),
    ) -> dict[str, Any]:
        """Last lines of a launcher log (scripts/windows), with tokens and secrets blanked out."""
        path = settings.log_dir / f"{source}.log" if settings.log_dir else None
        if path is None or not path.is_file():
            return {"source": source, "available": False, "lines": []}
        with path.open("rb") as f:
            f.seek(0, 2)
            f.seek(max(0, f.tell() - LOG_TAIL_BYTES))
            text = f.read().decode("utf-8", "replace").lstrip("\ufeff")
        tail = text.splitlines()[-lines:]
        return {"source": source, "available": True, "lines": [redact(line, secrets) for line in tail]}

    # -- live stream ------------------------------------------------------------------------

    @app.websocket("/stream")
    async def stream(ws: WebSocket) -> None:
        """Protocol (JSON messages):
        client → {"type":"auth","token":...} first, then {"type":"subscribe"|"unsubscribe","symbols":[...]}
        server → {"type":"ticks","data":{symbol: tick}} for symbols whose tick changed, with the day's
                 bidhigh, bidlow and price_change,
                 {"type":"account","data":...}, {"type":"positions","data":[...]} and
                 {"type":"orders","data":[...]} (pending orders) about once a second, and
                 {"type":"notification","data":...} as alerts trigger and trade events happen.
        """
        await ws.accept()
        try:
            first = await asyncio.wait_for(ws.receive_json(), timeout=STREAM_AUTH_TIMEOUT_S)
        except (asyncio.TimeoutError, WebSocketDisconnect, ValueError):
            await ws.close(code=WS_UNAUTHORIZED)
            return
        if not isinstance(first, dict) or first.get("type") != "auth" or not token_ok(first.get("token")):
            await ws.close(code=WS_UNAUTHORIZED)
            return

        subscribed: set[str] = set()

        async def read() -> None:
            while True:
                msg = await ws.receive_json()
                if not isinstance(msg, dict):
                    continue
                names = {s for s in msg.get("symbols", []) if isinstance(s, str)}
                if msg.get("type") == "subscribe":
                    subscribed.update(names)
                elif msg.get("type") == "unsubscribe":
                    subscribed.difference_update(names)

        reader = asyncio.create_task(read())
        loop = asyncio.get_running_loop()
        pending: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        stop_listening = monitor.listen(lambda item: loop.call_soon_threadsafe(pending.put_nowait, item))
        last_seen: dict[str, Any] = {}
        account_every = max(1, round(1 / settings.quote_interval_s))
        n = 0
        try:
            while not reader.done():
                while not pending.empty():
                    await ws.send_json({"type": "notification", "data": pending.get_nowait()})
                if subscribed:
                    ticks = await asyncio.to_thread(terminal.ticks, sorted(subscribed))
                    changed = {s: t for s, t in ticks.items() if t.get("time_msc") != last_seen.get(s)}
                    if changed:
                        last_seen.update({s: t.get("time_msc") for s, t in changed.items()})
                        data = await asyncio.to_thread(terminal.add_day_figures, changed)
                        await ws.send_json({"type": "ticks", "data": data})
                if n % account_every == 0:
                    try:
                        account_data = await asyncio.to_thread(terminal.account)
                        positions_data = await asyncio.to_thread(terminal.positions)
                        orders_data = await asyncio.to_thread(terminal.orders)
                    except TerminalError as exc:
                        await ws.send_json({"type": "error", "code": exc.code, "message": exc.message})
                    else:
                        await ws.send_json({"type": "account", "data": account_data})
                        await ws.send_json({"type": "positions", "data": positions_data})
                        await ws.send_json({"type": "orders", "data": orders_data})
                n += 1
                await asyncio.sleep(settings.quote_interval_s)
        except WebSocketDisconnect:
            pass
        finally:
            stop_listening()
            reader.cancel()

    return app
