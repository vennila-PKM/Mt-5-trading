import pytest

from gateway.config import Settings, load_dotenv


def test_requires_a_long_token():
    with pytest.raises(ValueError):
        Settings.from_env({"GATEWAY_API_TOKEN": "short"})
    with pytest.raises(ValueError):
        Settings.from_env({})


def test_reads_values_and_defaults():
    s = Settings.from_env({"GATEWAY_API_TOKEN": "x" * 32, "GATEWAY_PORT": "9000", "MT5_TERMINAL_PATH": ""})
    assert s.port == 9000
    assert s.host == "127.0.0.1"
    assert s.terminal_path is None
    assert s.deviation_points == 20


def test_dotenv_parsing(tmp_path):
    env = tmp_path / ".env"
    env.write_text('# comment\nA=1\n\nB = "two"\nnot a pair\n', encoding="utf-8")
    assert load_dotenv(env) == {"A": "1", "B": "two"}
    assert load_dotenv(tmp_path / "missing") == {}


@pytest.mark.parametrize(("value", "enabled"), [(None, False), ("", False), ("0", False), ("1", True), ("on", True)])
def test_docs_are_opt_in(value, enabled):
    env = {"GATEWAY_API_TOKEN": "t" * 40, **({} if value is None else {"GATEWAY_DOCS": value})}
    assert Settings.from_env(env).docs_enabled is enabled
