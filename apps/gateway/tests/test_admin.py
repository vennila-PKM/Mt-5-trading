"""Gateway endpoints for the admin panel: overview, logs (redacted), removing a phone by id."""

import pytest
from fastapi.testclient import TestClient

from gateway.api import create_app, redact
from gateway.config import Settings
from gateway.push import device_id
from gateway.terminal import Terminal

from .fake_mt5 import FakeMT5

TOKEN = "t" * 40
AUTH = {"Authorization": f"Bearer {TOKEN}"}
PHONE = "ExponentPushToken[abcdefghij123456]"
OTHER = "ExponentPushToken[zyxwvutsrq654321]"


@pytest.fixture
def log_dir(tmp_path):
    d = tmp_path / "logs"
    d.mkdir()
    return d


@pytest.fixture
def client(tmp_path, log_dir):
    settings = Settings(api_token=TOKEN, quote_interval_s=0.01, monitor_interval_s=0, data_dir=tmp_path / "data",
                        log_dir=log_dir, expo_access_token="expo-secret-value")
    app = create_app(Terminal(FakeMT5(), clock=lambda: 1_700_000_000.0), settings)
    with TestClient(app) as c:
        yield c


def test_admin_endpoints_need_the_token(client):
    for path in ("/admin/overview", "/admin/logs"):
        assert client.get(path).status_code == 401
    assert client.post(f"/push/devices/{device_id(PHONE)}/remove").status_code == 401


def test_overview_has_terminal_and_gateway_health(client):
    client.post("/push/devices", headers=AUTH, json={"token": PHONE})
    client.post("/alerts", headers=AUTH, json={"symbol": "EURUSD", "field": "bid", "condition": "above", "price": 2.0})
    body = client.get("/admin/overview", headers=AUTH).json()
    assert body["connected"] is True and body["account"]["login"]
    gw = body["gateway"]
    assert gw["version"] == "0.1.0"
    assert gw["uptime_s"] >= 0 and gw["started_at"] > 0
    assert gw["terminal_reconnects"] == 0
    assert gw["push"] == {"enabled": True, "content": "full", "devices": 1}
    assert gw["alerts_active"] == 1
    assert gw["logs_available"] is True


def test_logs_tail_and_redaction(client, log_dir):
    lines = [f"line {i}" for i in range(10)] + [
        f"INFO request with Authorization: Bearer {TOKEN}",
        "cloudflared --token eyJhIjoiMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAiLCJ0IjoiMDAwMDAw",
        f"push to {PHONE} ok",
        "expo token expo-secret-value used",
    ]
    (log_dir / "gateway.log").write_text("﻿" + "\n".join(lines) + "\n", encoding="utf-8")
    body = client.get("/admin/logs?source=gateway&lines=5", headers=AUTH).json()
    assert body["available"] is True
    got = body["lines"]
    assert got[0] == "line 9"
    text = "\n".join(got)
    assert TOKEN not in text and "eyJhIjoi" not in text and PHONE not in text and "expo-secret-value" not in text
    assert "Bearer [redacted]" in text and "[push token]" in text


def test_logs_unknown_source_is_rejected_and_missing_file_is_reported(client):
    assert client.get("/admin/logs?source=../../.env", headers=AUTH).status_code == 422
    assert client.get("/admin/logs?source=tunnel", headers=AUTH).json() == {"source": "tunnel", "available": False, "lines": []}
    assert client.get("/admin/logs?lines=5000", headers=AUTH).status_code == 422


def test_remove_a_phone_by_id(client):
    for token in (PHONE, OTHER):
        client.post("/push/devices", headers=AUTH, json={"token": token})
    devices = client.get("/push/devices", headers=AUTH).json()["devices"]
    assert {d["id"] for d in devices} == {device_id(PHONE), device_id(OTHER)}
    assert all("[" not in d["token"] for d in devices)  # full tokens never leave the gateway
    assert client.post(f"/push/devices/{device_id(PHONE)}/remove", headers=AUTH).status_code == 204
    assert [d["id"] for d in client.get("/push/devices", headers=AUTH).json()["devices"]] == [device_id(OTHER)]
    assert client.post(f"/push/devices/{device_id(PHONE)}/remove", headers=AUTH).status_code == 404


def test_device_id_is_stable_and_short():
    assert device_id(PHONE) == device_id(PHONE) != device_id(OTHER)
    assert len(device_id(PHONE)) == 16


def test_redact_keeps_ordinary_text():
    assert redact("INFO: 127.0.0.1 - GET /account 200", []) == "INFO: 127.0.0.1 - GET /account 200"


def test_log_dir_setting(tmp_path):
    base = {"GATEWAY_API_TOKEN": TOKEN}
    assert Settings.from_env({**base, "LOCALAPPDATA": str(tmp_path)}).log_dir == tmp_path / "Trader" / "logs"
    assert Settings.from_env({**base, "GATEWAY_LOG_DIR": str(tmp_path / "x")}).log_dir == tmp_path / "x"
    assert Settings.from_env(base).log_dir is None
