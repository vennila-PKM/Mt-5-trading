from datetime import datetime, timedelta, timezone

from gateway.terminal import Terminal

from .fake_mt5 import FakeMT5

TICK_TIME = 1_700_000_000  # the fake EURUSD tick time, in server-clock seconds


class Clock:
    def __init__(self, now: float):
        self.now = now

    def __call__(self) -> float:
        return self.now


def test_offset_measured_from_fresh_tick():
    clock = Clock(TICK_TIME - 7200 + 25)  # server is 2 h ahead; tick is 25 s old
    assert Terminal(FakeMT5(), clock=clock).server_offset_s() == 7200


def test_negative_and_half_hour_offsets():
    assert Terminal(FakeMT5(), clock=Clock(TICK_TIME + 5 * 3600)).server_offset_s() == -5 * 3600
    assert Terminal(FakeMT5(), clock=Clock(TICK_TIME - 5.5 * 3600)).server_offset_s() == int(5.5 * 3600)


def test_stale_tick_gives_no_offset_until_one_is_measured():
    clock = Clock(TICK_TIME - 7200 + 900)  # 15 min off any half-hour step: market closed
    assert Terminal(FakeMT5(), clock=clock).server_offset_s() is None


def test_last_good_offset_survives_stale_ticks():
    clock = Clock(TICK_TIME - 7200)
    terminal = Terminal(FakeMT5(), clock=clock)
    assert terminal.server_offset_s() == 7200
    clock.now += 3 * 86400 + 900  # days later, tick unchanged (weekend)
    assert terminal.server_offset_s() == 7200


def test_history_range_is_shifted_onto_server_clock():
    mt5 = FakeMT5()
    terminal = Terminal(mt5, clock=Clock(TICK_TIME - 7200))
    start = datetime(2026, 1, 1, tzinfo=timezone.utc)
    end = datetime(2026, 1, 2, tzinfo=timezone.utc)
    terminal.history_deals(start, end)
    assert mt5.history_calls[-1] == (start + timedelta(hours=2), end + timedelta(hours=2))


def test_only_market_watch_symbols_are_used():
    mt5 = FakeMT5()
    mt5.symbols_by_name["EURUSD"] = mt5.symbols_by_name["EURUSD"]._replace(visible=False)
    assert Terminal(mt5, clock=Clock(TICK_TIME)).server_offset_s() is None
