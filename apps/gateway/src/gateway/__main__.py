"""Run the gateway:  python -m gateway   (from apps/gateway, with the venv active)."""

from __future__ import annotations

import sys

import uvicorn

from .api import create_app
from .config import Settings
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
    uvicorn.run(create_app(terminal, settings), host=settings.host, port=settings.port)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
