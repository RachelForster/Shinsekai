"""Unit and HTTP bridge tests for staging system-picked uploaded files."""

from __future__ import annotations

import json
import os
from pathlib import Path
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from core.media.staged_uploads import (
    STAGED_UPLOAD_CACHE_SUBDIR,
    STAGED_UPLOAD_MAX_BATCHES,
    cleanup_stale_staged_uploads,
    stage_uploaded_files,
)
from frontend_bridge_core.tools import _local_file_access_roots
from sdk.host.path_utils import safe_existing_file_path


def _multipart_request(url: str, token: str, parts: list[tuple[str, bytes]]) -> tuple[int, dict]:
    boundary = "----ShinsekaiBoundary7d9c2a"
    chunks: list[bytes] = []
    for filename, payload in parts:
        chunks.append(f"--{boundary}\r\n".encode("ascii"))
        chunks.append(
            (
                'Content-Disposition: form-data; name="files"; '
                f'filename="{filename}"\r\n'
                "Content-Type: application/octet-stream\r\n\r\n"
            ).encode("utf-8")
        )
        chunks.append(payload)
        chunks.append(b"\r\n")
    chunks.append(f"--{boundary}--\r\n".encode("ascii"))
    body = b"".join(chunks)

    req = Request(
        url,
        data=body,
        headers={
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Content-Length": str(len(body)),
            "X-Shinsekai-Bridge-Token": token,
        },
        method="POST",
    )
    with urlopen(req, timeout=5.0) as resp:
        return int(resp.status), json.loads(resp.read().decode("utf-8"))


def test_stage_uploaded_files_handles_chinese_duplicates_and_rejects_invalid(
    tmp_path: Path,
) -> None:
    src_a = tmp_path / "src_a"
    src_b = tmp_path / "src_b"
    src_a.mkdir()
    src_b.mkdir()
    chinese = src_a / "星奈立绘.png"
    dup_one = src_a / "dup.png"
    dup_two = src_b / "dup.png"
    chinese.write_bytes(b"cn-png")
    dup_one.write_bytes(b"first")
    dup_two.write_bytes(b"second")

    staged = stage_uploaded_files([chinese, dup_one, dup_two], project_root=tmp_path)
    assert len(staged) == 3
    staged_root = (tmp_path / "data" / "cache" / STAGED_UPLOAD_CACHE_SUBDIR).resolve()
    for item in staged:
        path = Path(item).resolve()
        assert path.is_file()
        assert staged_root in path.parents
    assert Path(staged[0]).name == "星奈立绘.png"
    assert Path(staged[1]).read_bytes() == b"first"
    assert Path(staged[2]).read_bytes() == b"second"
    assert Path(staged[1]).resolve() != Path(staged[2]).resolve()

    with pytest.raises(ValueError):
        stage_uploaded_files([], project_root=tmp_path)
    with pytest.raises(ValueError):
        stage_uploaded_files(["../secret.txt"], project_root=tmp_path)
    with pytest.raises(FileNotFoundError):
        stage_uploaded_files([tmp_path / "missing.char"], project_root=tmp_path)
    with pytest.raises(FileNotFoundError):
        stage_uploaded_files([src_a], project_root=tmp_path)


def test_http_stage_upload_route_stages_files_within_local_access_roots(
    monkeypatch, tmp_path: Path
) -> None:
    from http.server import ThreadingHTTPServer
    import threading

    from application.runtime.state import BridgeState
    from frontend_bridge_core.routes.api import FrontendBridgeHandler

    monkeypatch.setenv("EASYAI_PROJECT_ROOT", str(tmp_path))
    monkeypatch.setenv("SHINSEKAI_PROJECT_ROOT", str(tmp_path))

    token = "test-stage-upload-token"
    state = BridgeState(
        config_manager=None,
        character_manager=None,
        background_manager=None,
        template_generator=None,
        app_root_dir=str(tmp_path),
        auth_token=token,
        project_root_dir=str(tmp_path),
    )
    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = state  # type: ignore[attr-defined]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        host, port = server.server_address[:2]
        status, payload = _multipart_request(
            f"http://{host}:{port}/api/files/stage-upload",
            token,
            [
                ("星奈角色.char", b"char-bytes"),
                ("dup.png", b"img-1"),
                ("dup.png", b"img-2"),
            ],
        )
        assert status == 200
        paths = payload["paths"]
        assert len(paths) == 3
        assert Path(paths[0]).name == "星奈角色.char"
        assert Path(paths[0]).read_bytes() == b"char-bytes"
        assert Path(paths[1]).read_bytes() == b"img-1"
        assert Path(paths[2]).read_bytes() == b"img-2"

        roots = _local_file_access_roots(state)
        for staged_path in paths:
            resolved = safe_existing_file_path(staged_path, roots=roots, field="path")
            assert resolved.is_file()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5.0)


def test_cleanup_stale_staged_uploads_prunes_expired_and_excess_batches(
    tmp_path: Path,
) -> None:
    stage_root = tmp_path / "data" / "cache" / STAGED_UPLOAD_CACHE_SUBDIR
    stage_root.mkdir(parents=True, exist_ok=True)
    now = 1_800_000_000.0

    expired = stage_root / "expired-batch"
    oldest_fresh = stage_root / "oldest-fresh"
    newer_fresh = stage_root / "newer-fresh"
    newest_fresh = stage_root / "newest-fresh"
    for folder, mtime in (
        (expired, now - 7_200.0),
        (oldest_fresh, now - 300.0),
        (newer_fresh, now - 100.0),
        (newest_fresh, now - 10.0),
    ):
        folder.mkdir()
        (folder / "item.txt").write_text(folder.name, encoding="utf-8")
        os.utime(folder, (mtime, mtime))

    removed = cleanup_stale_staged_uploads(
        project_root=tmp_path,
        max_age_seconds=3_600.0,
        max_batches=2,
        now=now,
    )
    assert removed == 2
    assert not expired.exists()
    assert not oldest_fresh.exists()
    assert newer_fresh.exists()
    assert newest_fresh.exists()

    source = tmp_path / "sample.png"
    source.write_bytes(b"png-bytes")
    base_ts = time.time() - 60.0
    for idx in range(STAGED_UPLOAD_MAX_BATCHES + 3):
        batch = stage_root / f"batch-{idx:02d}"
        batch.mkdir(exist_ok=True)
        (batch / "a.txt").write_text("x", encoding="utf-8")
        ts = base_ts + idx * 0.1
        os.utime(batch, (ts, ts))

    stage_uploaded_files([source], project_root=tmp_path)
    remaining = [entry for entry in stage_root.iterdir() if entry.is_dir()]
    assert len(remaining) <= STAGED_UPLOAD_MAX_BATCHES


def test_http_stage_upload_handles_part_index_collision_and_structured_errors(
    monkeypatch, tmp_path: Path
) -> None:
    from http.server import ThreadingHTTPServer
    import threading

    from application.runtime.state import BridgeState
    from frontend_bridge_core.routes.api import FrontendBridgeHandler
    import frontend_bridge_core.routes.transfer_routes as transfer_routes

    monkeypatch.setenv("EASYAI_PROJECT_ROOT", str(tmp_path))
    monkeypatch.setenv("SHINSEKAI_PROJECT_ROOT", str(tmp_path))

    token = "test-stage-upload-token"
    state = BridgeState(
        config_manager=None,
        character_manager=None,
        background_manager=None,
        template_generator=None,
        app_root_dir=str(tmp_path),
        auth_token=token,
        project_root_dir=str(tmp_path),
    )
    server = ThreadingHTTPServer(("127.0.0.1", 0), FrontendBridgeHandler)
    server.state = state  # type: ignore[attr-defined]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        host, port = server.server_address[:2]
        url = f"http://{host}:{port}/api/files/stage-upload"
        status, payload = _multipart_request(
            url,
            token,
            [
                ("part_1", b"first-part-1"),
                ("part_1", b"second-part-1"),
            ],
        )
        assert status == 200
        assert [Path(item).read_bytes() for item in payload["paths"]] == [
            b"first-part-1",
            b"second-part-1",
        ]

        def _raise_invalid(*_args, **_kwargs):
            raise ValueError("bad upload path")

        monkeypatch.setattr(transfer_routes, "stage_uploaded_files", _raise_invalid)
        with pytest.raises(HTTPError) as exc_info:
            _multipart_request(url, token, [("test.txt", b"hello")])
        assert exc_info.value.code == 400
        err_payload = json.loads(exc_info.value.read().decode("utf-8"))
        assert err_payload["errorCode"] == "files_stage_upload_invalid"

        def _raise_io(*_args, **_kwargs):
            raise OSError("disk full")

        monkeypatch.setattr(transfer_routes, "stage_uploaded_files", _raise_io)
        with pytest.raises(HTTPError) as exc_io:
            _multipart_request(url, token, [("test.txt", b"hello")])
        assert exc_io.value.code == 500
        io_payload = json.loads(exc_io.value.read().decode("utf-8"))
        assert io_payload["errorCode"] == "files_stage_upload_failed"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5.0)
