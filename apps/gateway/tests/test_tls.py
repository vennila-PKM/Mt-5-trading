"""HTTPS settings, the guard against plain HTTP on the network, and a real TLS round trip through uvicorn."""

import json
import shutil
import socket
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.request

import pytest
import uvicorn
from websockets.sync.client import connect as ws_connect

from gateway.__main__ import server_options
from gateway.api import create_app
from gateway.config import Settings, is_loopback
from gateway.terminal import Terminal

from .fake_mt5 import FakeMT5

TOKEN = "t" * 40
BASE = {"GATEWAY_API_TOKEN": TOKEN}


def _openssl(*args: str) -> None:
    subprocess.run(["openssl", *args], check=True, capture_output=True, timeout=60)


@pytest.fixture
def cert_pair(tmp_path):
    """A throwaway self-signed certificate for localhost / 127.0.0.1, made for this test only."""
    if shutil.which("openssl") is None:
        pytest.skip("openssl is not on PATH")
    cert, key = tmp_path / "cert.pem", tmp_path / "key.pem"
    _openssl(
        "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
        "-keyout", str(key), "-out", str(cert),
        "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
    )
    return cert, key


def test_default_is_plain_http_on_loopback_only():
    s = Settings.from_env(BASE)
    assert s.host == "127.0.0.1"
    assert s.scheme == "http"
    assert s.tls_cert is None and s.tls_key is None and not s.allow_insecure_http
    assert server_options(s) == {"host": "127.0.0.1", "port": 8000}


@pytest.mark.parametrize("host", ["127.0.0.1", "127.5.0.1", "::1", "[::1]", "localhost", "LOCALHOST"])
def test_loopback_hosts(host):
    assert is_loopback(host)


@pytest.mark.parametrize("host", ["0.0.0.0", "::", "192.168.1.5", "10.0.2.2", "100.64.0.1", "gateway.example.com"])
def test_network_hosts(host):
    assert not is_loopback(host)


def test_network_host_without_certificate_is_refused():
    with pytest.raises(ValueError, match="GATEWAY_TLS_CERT"):
        Settings.from_env({**BASE, "GATEWAY_HOST": "0.0.0.0"})


def test_network_host_without_certificate_needs_the_explicit_override():
    s = Settings.from_env({**BASE, "GATEWAY_HOST": "100.64.0.1", "GATEWAY_ALLOW_INSECURE_HTTP": "1"})
    assert s.allow_insecure_http and s.scheme == "http"
    assert "ssl_certfile" not in server_options(s)
    with pytest.raises(ValueError):
        Settings.from_env({**BASE, "GATEWAY_HOST": "100.64.0.1", "GATEWAY_ALLOW_INSECURE_HTTP": "maybe"})


def test_certificate_and_key_go_together(tmp_path):
    (tmp_path / "c.pem").write_text("x")
    with pytest.raises(ValueError, match="both"):
        Settings.from_env({**BASE, "GATEWAY_TLS_CERT": str(tmp_path / "c.pem")})
    with pytest.raises(ValueError, match="both"):
        Settings.from_env({**BASE, "GATEWAY_TLS_KEY": str(tmp_path / "c.pem")})


def test_missing_certificate_file_is_named(tmp_path):
    missing = tmp_path / "nope.pem"
    with pytest.raises(ValueError, match="GATEWAY_TLS_CERT: no file"):
        Settings.from_env({**BASE, "GATEWAY_TLS_CERT": str(missing), "GATEWAY_TLS_KEY": str(missing)})


def test_files_that_are_not_pem_are_refused(tmp_path):
    cert, key = tmp_path / "cert.pem", tmp_path / "key.pem"
    cert.write_text("not a certificate")
    key.write_text("not a key")
    with pytest.raises(ValueError, match="cannot be used together"):
        Settings.from_env({**BASE, "GATEWAY_TLS_CERT": str(cert), "GATEWAY_TLS_KEY": str(key)})


def test_key_that_does_not_match_the_certificate_is_refused(cert_pair, tmp_path):
    cert, _ = cert_pair
    other_key = tmp_path / "other.pem"
    _openssl("genpkey", "-algorithm", "RSA", "-pkeyopt", "rsa_keygen_bits:2048", "-out", str(other_key))
    with pytest.raises(ValueError, match="cannot be used together"):
        Settings.from_env({**BASE, "GATEWAY_TLS_CERT": str(cert), "GATEWAY_TLS_KEY": str(other_key)})


def test_password_protected_key_is_refused_without_prompting(cert_pair, tmp_path):
    cert, key = cert_pair
    locked = tmp_path / "locked.pem"
    _openssl("pkey", "-in", str(key), "-aes256", "-passout", "pass:example-only", "-out", str(locked))
    with pytest.raises(ValueError, match="cannot be used together"):
        Settings.from_env({**BASE, "GATEWAY_TLS_CERT": str(cert), "GATEWAY_TLS_KEY": str(locked)})


def test_certificate_enables_https_on_any_host(cert_pair):
    cert, key = cert_pair
    s = Settings.from_env({**BASE, "GATEWAY_HOST": "0.0.0.0", "GATEWAY_TLS_CERT": str(cert), "GATEWAY_TLS_KEY": str(key)})
    assert s.scheme == "https"
    assert server_options(s) == {"host": "0.0.0.0", "port": 8000, "ssl_certfile": str(cert), "ssl_keyfile": str(key)}


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def test_gateway_serves_https_and_wss(cert_pair):
    cert, key = cert_pair
    port = _free_port()
    settings = Settings.from_env({
        **BASE, "GATEWAY_PORT": str(port), "GATEWAY_TLS_CERT": str(cert), "GATEWAY_TLS_KEY": str(key),
    })
    settings = Settings(**{**settings.__dict__, "data_dir": None, "monitor_interval_s": 0, "push_enabled": False})
    app = create_app(Terminal(FakeMT5()), settings)
    server = uvicorn.Server(uvicorn.Config(app, log_level="warning", **server_options(settings)))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + 15
        while not server.started:
            assert thread.is_alive() and time.monotonic() < deadline, "server did not start"
            time.sleep(0.05)

        trust = ssl.create_default_context(cafile=str(cert))
        req = urllib.request.Request(f"https://127.0.0.1:{port}/account", headers={"Authorization": f"Bearer {TOKEN}"})
        with urllib.request.urlopen(req, context=trust, timeout=10) as resp:
            assert resp.status == 200
            assert json.load(resp)["login"]

        # A client that does not trust the certificate is turned away by its own TLS check.
        with pytest.raises(urllib.error.URLError, match="CERTIFICATE_VERIFY_FAILED"):
            urllib.request.urlopen(f"https://127.0.0.1:{port}/health", context=ssl.create_default_context(), timeout=10)

        # Plain HTTP to the TLS port gets no API response.
        with pytest.raises((urllib.error.URLError, ConnectionError, OSError)):
            urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=10).read()

        with ws_connect(f"wss://127.0.0.1:{port}/stream", ssl=trust, open_timeout=10) as ws:
            ws.send(json.dumps({"type": "auth", "token": TOKEN}))
            ws.send(json.dumps({"type": "subscribe", "symbols": ["EURUSD"]}))
            seen = {json.loads(ws.recv(timeout=10))["type"] for _ in range(4)}
            assert seen & {"ticks", "account", "positions", "orders"}
    finally:
        server.should_exit = True
        thread.join(timeout=10)
