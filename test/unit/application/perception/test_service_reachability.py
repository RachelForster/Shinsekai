"""The stage learns that shared frames reach nobody, and that they do again."""

from __future__ import annotations

from email.message import Message
import time
import urllib.error

import pytest

from application.perception.service_reachability import is_connection_failure, recheck_service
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
        return {"ok": self.healthy}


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
    recheck_service(coord, cfg, 100.0)
    assert client.probes == 0  # nothing to recheck

    coord._service_unreachable = True
    recheck_service(coord, cfg, 100.0)
    recheck_service(coord, cfg, 101.0)  # not on every wake-up
    assert client.probes == 1 and coord.status_snapshot()["serviceUnreachable"] is True

    client.healthy = True
    recheck_service(coord, cfg, 105.0)
    assert coord.status_snapshot()["serviceUnreachable"] is False and published[-1] is False


def test_only_a_failed_connection_counts():
    assert is_connection_failure(REFUSED)
    assert not is_connection_failure(TimeoutError("slow answer"))
    assert not is_connection_failure(urllib.error.HTTPError("http://x", 503, "loading", Message(), None))
