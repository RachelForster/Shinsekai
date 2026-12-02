"""Unit and HTTP bridge tests for staging system-picked uploaded files."""

from __future__ import annotations

import json
from pathlib import Path
from urllib.request import Request, urlopen

import pytest

from core.media.staged_uploads import STAGED_UPLOAD_CACHE_SUBDIR, stage_uploaded_files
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
