"""Run the gateway:  python -m gateway   (from apps/gateway, with the venv active)."""

from __future__ import annotations

import sys

import uvicorn

from .api import create_app
from .config import Settings, is_loopback
from .terminal import Terminal


def main() -> int:
    try:
        settings = Settings.from_env()
    except ValueError as exc:
        print(f"Configuration error: {exc}", file=sys.stderr)
        return 2
    try:
        import MetaTrader5 as mt5
    except ImportError:
        print("The MetaTrader5 package is not installed (it is available on Windows only).", file=sys.stderr)
        return 2

    terminal = Terminal(mt5, path=settings.terminal_path, deviation=settings.deviation_points)
    if settings.allow_insecure_http and not settings.tls_cert and not is_loopback(settings.host):
        print(
            f"Warning: serving plain HTTP on {settings.host} (GATEWAY_ALLOW_INSECURE_HTTP). "
            "Use this only on a network that is already encrypted.",
            file=sys.stderr,
        )
    uvicorn.run(create_app(terminal, settings), **server_options(settings))
    return 0


def server_options(settings: Settings) -> dict[str, object]:
    """Keyword arguments for uvicorn.run: where to listen, and the certificate when serving HTTPS."""
    options: dict[str, object] = {"host": settings.host, "port": settings.port}
    if settings.tls_cert and settings.tls_key:
        options["ssl_certfile"] = str(settings.tls_cert)
        options["ssl_keyfile"] = str(settings.tls_key)
    return options


if __name__ == "__main__":
    raise SystemExit(main())
