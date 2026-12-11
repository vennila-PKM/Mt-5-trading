"""Gateway settings, read from environment variables (optionally loaded from apps/gateway/.env)."""

from __future__ import annotations

import os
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
        )
