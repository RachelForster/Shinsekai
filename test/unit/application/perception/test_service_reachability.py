"""The stage learns that shared frames reach nobody, and that they do again."""

from __future__ import annotations

from dataclasses import replace
from email.message import Message
import time
import urllib.error

import pytest

from ai.perception.decision_client import PerceptionDecisionClient
from application.perception.service_reachability import check_service, is_connection_failure
from test.unit.application.perception.privacy_fakes import (
    SHARED_WINDOW,
    FakeClient,
    FakeDesktop,
    FakeProbe,
    api_config,
    make_coordinator,
    share,
    text_frame,
)

REFUSED = urllib.error.URLError(ConnectionRefusedError(10061, "refused"))


class _Client(FakeClient):
    def __init__(self) -> None:
        super().__init__()
        self.error: Exception | None = REFUSED
        self.healthy = False
        self.refused = False
        self.probes = 0

    def _fail(self) -> None:
        if self.error is not None:
            raise self.error

    def read_screen_text(self, frame, cfg):
        self._fail()
        return super().read_screen_text(frame, cfg)

    def decide(self, snapshot, cfg, **kwargs):
        self._fail()
        return super().decide(snapshot, cfg, **kwargs)

    def probe_health(self, _cfg, *, timeout):
        self.probes += 1
        return {"ok": self.healthy, "connectionFailed": self.refused}


@pytest.fixture
def stage():
    client = _Client()
    desktop = FakeDesktop(focused=SHARED_WINDOW.handle)
    coord = make_coordinator(api_config(), desktop=desktop, probe=FakeProbe(desktop, {}), client=client)
    published: list[bool] = []
    coord._publish_state = lambda state: published.append(state["serviceUnreachable"])
    share(coord)
    yield coord, client, published
    coord.stop()


def _send_frame(coord) -> None:
    coord.ingest({
        "source": "screen_share", "screenShareActive": True, "capturedAtMs": time.time() * 1000,
        "imageBase64": text_frame("subtitle", mode="bottom").image_base64, "width": 64, "height": 36,
    })


def _wait_for(check) -> None:
    deadline = time.monotonic() + 6
    while not check():
        assert time.monotonic() < deadline
        time.sleep(0.02)


def test_a_refused_connection_is_published_until_the_share_ends(stage):
    coord, _client, published = stage
    coord.start()
    _send_frame(coord)
    _wait_for(lambda: coord.status_snapshot()["serviceUnreachable"])
    _wait_for(lambda: published and published[-1])

    coord.ingest({"source": "screen_share", "screenShareActive": False})
    assert coord.status_snapshot()["serviceUnreachable"] is False


def test_the_service_coming_up_is_noticed_without_a_new_frame(stage):
    coord, client, published = stage
    cfg = coord.current_config()
    coord._service_unreachable = True
    check_service(coord, cfg, 100.0)
    check_service(coord, cfg, 101.0)  # not on every wake-up
    assert client.probes == 1 and coord.status_snapshot()["serviceUnreachable"] is True

    client.healthy = True
    check_service(coord, cfg, 105.0)
    assert coord.status_snapshot()["serviceUnreachable"] is False and published[-1] is False


def test_a_still_screen_without_text_reading_also_notices_that_the_service_is_gone():
    client = _Client()
    client.refused = True
    desktop = FakeDesktop(focused=SHARED_WINDOW.handle)
    coord = make_coordinator(
        api_config(perception_ocr_enabled=False), desktop=desktop, probe=FakeProbe(desktop, {}), client=client
    )
    share(coord)
    coord.start()
    try:
        _wait_for(lambda: coord.status_snapshot()["serviceUnreachable"])  # no frame was ever sent
    finally:
        coord.stop()


def test_a_running_service_is_asked_rarely_and_only_when_nothing_else_would_tell(stage):
    coord, client, _published = stage
    cfg = coord.current_config()
    client.healthy = True
    for now in (100.0, 104.0, 109.0):
        check_service(coord, cfg, now)
    assert client.probes == 1

    coord._last_ocr_monotonic = 111.0  # that request tells just as well
    check_service(coord, cfg, 115.0)
    coord._last_ocr_monotonic, coord._last_infer_monotonic = 0.0, 118.0
    check_service(coord, cfg, 122.0)
    check_service(coord, replace(cfg, base_url="https://api.example.com/v1"), 200.0)  # not a paid one far away
    coord._capture_paused = True
    check_service(coord, cfg, 200.0)
    assert client.probes == 1

    coord._capture_paused = False
    client.healthy = False
    check_service(coord, cfg, 200.0)  # busy: it took the request but did not answer in time
    assert client.probes == 2 and coord.status_snapshot()["serviceUnreachable"] is False
    client.refused = True
    check_service(coord, cfg, 210.0)
    assert coord.status_snapshot()["serviceUnreachable"] is True


def test_an_answer_for_a_share_that_has_ended_is_dropped(stage):
    coord, client, _published = stage
    client.refused = True
    probe = client.probe_health

    def restart_meanwhile(cfg, *, timeout):
        coord._screen_generation += 1
        return probe(cfg, timeout=timeout)

    client.probe_health = restart_meanwhile
    check_service(coord, coord.current_config(), 100.0)
    assert client.probes == 1 and coord.status_snapshot()["serviceUnreachable"] is False


def test_the_health_answer_tells_a_missing_service_from_a_slow_one(stage):
    cfg = stage[0].current_config()
    client = PerceptionDecisionClient()
    for error, failed in ((REFUSED, True), (TimeoutError("slow answer"), False)):
        def refuse(*_args, _error=error, **_kwargs):
            raise _error

        client._open = refuse
        health = client.probe_health(cfg)
        assert health["ok"] is False and health["connectionFailed"] is failed


def test_only_a_failed_connection_counts():
    assert is_connection_failure(REFUSED)
    assert not is_connection_failure(TimeoutError("slow answer"))
    assert not is_connection_failure(urllib.error.HTTPError("http://x", 503, "loading", Message(), None))
