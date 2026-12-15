"""Gateway settings, read from environment variables (optionally loaded from apps/gateway/.env)."""

from __future__ import annotations

import ipaddress
import os
import ssl
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

MIN_TOKEN_LENGTH = 32


def load_dotenv(path: Path) -> dict[str, str]:
    """Parse a simple KEY=VALUE file. Blank lines and # comments are ignored."""
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


@dataclass(frozen=True)
class Settings:
    api_token: str
    terminal_path: str | None = None
    host: str = "127.0.0.1"
    port: int = 8000
    deviation_points: int = 20
    quote_interval_s: float = 0.25
    data_dir: Path | None = None
    """Where alerts and notifications are kept; None keeps them in memory only."""
    monitor_interval_s: float = 1.0
    """How often alerts and trade activity are checked; 0 turns the background check off."""
    docs_enabled: bool = False
    """Serve the interactive API description at /docs. It needs no token."""
    push_enabled: bool = True
    """Forward notifications to phones registered for remote push (through Expo's push service)."""
    push_content: str = "full"
    """'full' sends titles and details as in the app; 'generic' only says what kind of event it was."""
    expo_access_token: str | None = None
    """Needed only when "enhanced push security" is switched on for the Expo project."""
    log_dir: Path | None = None
    """Where the Windows launchers (scripts/windows) write logs; served read-only at /admin/logs."""
    tls_cert: Path | None = None
    """Certificate chain (PEM) for serving HTTPS directly; None serves plain HTTP."""
    tls_key: Path | None = None
    """Private key (PEM, unencrypted) for tls_cert."""
    allow_insecure_http: bool = False
    """Serve plain HTTP on a non-loopback address anyway (only for a network that is already encrypted)."""

    @property
    def scheme(self) -> str:
        return "https" if self.tls_cert else "http"

    @classmethod
    def from_env(cls, env: Mapping[str, str] | None = None) -> Settings:
        if env is None:
            env = {**load_dotenv(Path(__file__).resolve().parents[2] / ".env"), **os.environ}
        token = env.get("GATEWAY_API_TOKEN", "")
        if len(token) < MIN_TOKEN_LENGTH:
            raise ValueError(
                f"GATEWAY_API_TOKEN must be a random string of at least {MIN_TOKEN_LENGTH} characters"
            )
        return cls(
            api_token=token,
            terminal_path=env.get("MT5_TERMINAL_PATH") or None,
            host=env.get("GATEWAY_HOST") or "127.0.0.1",
            port=int(env.get("GATEWAY_PORT") or 8000),
            deviation_points=int(env.get("GATEWAY_DEVIATION_POINTS") or 20),
            data_dir=Path(env.get("GATEWAY_DATA_DIR") or Path(__file__).resolve().parents[2] / "data"),
            docs_enabled=(env.get("GATEWAY_DOCS") or "").strip().lower() in _TRUE,
            push_enabled=(env.get("GATEWAY_PUSH") or "on").strip().lower() not in ("off", "0", "false", "no"),
            push_content=_push_content(env.get("GATEWAY_PUSH_CONTENT")),
            expo_access_token=env.get("EXPO_ACCESS_TOKEN") or None,
            log_dir=_log_dir(env),
            **_tls_settings(env),
        )


def _push_content(value: str | None) -> str:
    content = (value or "full").strip().lower()
    if content not in ("full", "generic"):
        raise ValueError("GATEWAY_PUSH_CONTENT must be 'full' or 'generic'")
    return content


_TRUE = ("1", "on", "true", "yes")


def is_loopback(host: str) -> bool:
    """True when host only accepts connections from this machine."""
    if host.strip().lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(host.strip("[]")).is_loopback
    except ValueError:
        return False  # any other host name may resolve to a public address


def _tls_settings(env: Mapping[str, str]) -> dict[str, object]:
    cert = env.get("GATEWAY_TLS_CERT") or None
    key = env.get("GATEWAY_TLS_KEY") or None
    allow_insecure = (env.get("GATEWAY_ALLOW_INSECURE_HTTP") or "").strip().lower() in _TRUE
    host = env.get("GATEWAY_HOST") or "127.0.0.1"
    if bool(cert) != bool(key):
        raise ValueError("Set both GATEWAY_TLS_CERT and GATEWAY_TLS_KEY, or neither")
    if cert and key:
        cert_path, key_path = Path(cert), Path(key)
        check_tls_files(cert_path, key_path)
        return {"tls_cert": cert_path, "tls_key": key_path, "allow_insecure_http": allow_insecure}
    if not is_loopback(host) and not allow_insecure:
        raise ValueError(
            f"GATEWAY_HOST={host} accepts connections from other machines, but no certificate is set, so the "
            "API token, account data and orders would cross the network unencrypted. Set GATEWAY_TLS_CERT and "
            "GATEWAY_TLS_KEY, or keep GATEWAY_HOST=127.0.0.1 behind an HTTPS reverse proxy "
            "(see docs/gateway-https.md). Only on a network that is already encrypted, such as a VPN, set "
            "GATEWAY_ALLOW_INSECURE_HTTP=1."
        )
    return {"allow_insecure_http": allow_insecure}


def check_tls_files(cert: Path, key: Path) -> None:
    """Fail at start-up, with a clear message, if the certificate and key cannot be used together."""
    for name, path in (("GATEWAY_TLS_CERT", cert), ("GATEWAY_TLS_KEY", key)):
        if not path.is_file():
            raise ValueError(f"{name}: no file at {path}")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    try:
        context.load_cert_chain(certfile=str(cert), keyfile=str(key), password=_no_password)
    except (ssl.SSLError, OSError) as exc:
        raise ValueError(
            f"GATEWAY_TLS_CERT / GATEWAY_TLS_KEY cannot be used together (PEM files, key without a password): {exc}"
        ) from None


def _no_password() -> bytes:
    # Called only for an encrypted key; returning nothing makes loading fail instead of prompting on the console.
    return b""


def _log_dir(env: Mapping[str, str]) -> Path | None:
    if env.get("GATEWAY_LOG_DIR"):
        return Path(env["GATEWAY_LOG_DIR"])
    local = env.get("LOCALAPPDATA")
    return Path(local) / "Trader" / "logs" if local else None
