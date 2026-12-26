"""Mirror upstream TTS bundles (e.g. GPT-SoVITS) to ModelScope sequentially."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from typing import Any, Callable, Sequence
import urllib.error
import urllib.parse
import urllib.request

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from core.model_assets.tts_bundle_manifest import load_tts_bundle_manifest
from scripts.portable.archive import compute_sha256
from scripts.portable.hub_providers import (
    ProviderUploadFn,
    UploadTargetConfig,
    VALID_REPO_TYPES,
    build_remote_url,
    make_default_upload_fn,
)

_SHA256_RE = re.compile(r"^[0-9a-fA-F]{64}$")
_HF_AUTH_HOST = "huggingface.co"
_MAX_AUTH_REDIRECTS = 5
_MS_REPO_NOT_FOUND_CODE = 10010205001

UPSTREAM_BUNDLE_SOURCES: dict[str, str] = {
    "gptso": (
        "https://huggingface.co/lj1995/GPT-SoVITS-windows-package/resolve/main/"
        "GPT-SoVITS-v2pro-20250604.7z"
    ),
    "gptso50": (
        "https://huggingface.co/lj1995/GPT-SoVITS-windows-package/resolve/main/"
        "GPT-SoVITS-v2pro-20250604-nvidia50.7z"
    ),
}


@dataclass(frozen=True)
class MirrorBundleSpec:
    """One upstream file to download, verify, and upload to ModelScope."""

    kind: str
    source_url: str
    remote_path: str
    expected_size: int | None = None
    expected_sha256: str = ""


@dataclass(frozen=True)
class MirrorItemResult:
    """Result for one mirrored bundle item."""

    kind: str
    remote_path: str
    status: str
    size_bytes: int
    sha256: str
    remote_url: str


DownloadFileFn = Callable[[str, Path, str], None]
RemoteInventoryFn = Callable[[UploadTargetConfig], dict[str, tuple[int, str]]]


def _validate_https_url(url: str) -> urllib.parse.SplitResult:
    """Validate that a download URL uses HTTPS with a non-empty host."""
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise ValueError(f"Only HTTPS URLs with a valid host are allowed: {url!r}")
    if parsed.username or parsed.password:
        raise ValueError("Download URLs must not embed credentials.")
    return parsed


def _is_hf_auth_host(url: str) -> bool:
    parsed = _validate_https_url(url)
    return (parsed.hostname or "").lower() == _HF_AUTH_HOST


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req: Any, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> None:
        return None


def _resolve_hf_download_target(url: str, hf_token: str) -> tuple[str, bool]:
    """Resolve HF redirects while sending HF_TOKEN only to huggingface.co."""
    _validate_https_url(url)
    if not hf_token or not _is_hf_auth_host(url):
        return url, False

    opener = urllib.request.build_opener(_NoRedirectHandler())
    current = url
    for _ in range(_MAX_AUTH_REDIRECTS):
        if not _is_hf_auth_host(current):
            return current, False
        req = urllib.request.Request(
            current,
            method="HEAD",
            headers={"Authorization": f"Bearer {hf_token}", "User-Agent": "shinsekai-tts-mirror"},
        )
        try:
            with opener.open(req, timeout=30):
                return current, True
        except urllib.error.HTTPError as exc:
            if exc.code in (301, 302, 303, 307, 308):
                location = exc.headers.get("Location", "").strip()
                if not location:
                    raise RuntimeError(f"Redirect without Location header for {current}") from exc
                current = urllib.parse.urljoin(current, location)
                _validate_https_url(current)
                continue
            raise
    raise RuntimeError(f"Too many redirects while resolving {url}")


def _default_download_file(url: str, dest_path: Path, hf_token: str = "") -> None:
    _validate_https_url(url)
    final_url, send_hf_auth = _resolve_hf_download_target(url, hf_token)
    cmd = [
        "curl", "-f", "--proto", "=https", "--proto-redir", "=https",
        "--retry", "3", "--retry-delay", "5", "--connect-timeout", "30",
        "-o", str(dest_path),
    ]
    if send_hf_auth:
        cmd.extend(["-H", f"Authorization: Bearer {hf_token}"])
    else:
        cmd.append("-L")
    cmd.append(final_url)
    subprocess.run(cmd, check=True)


def _is_modelscope_repo_not_found(body: str) -> bool:
    try:
        payload = json.loads(body)
    except json.JSONDecodeError:
        return False
    if not isinstance(payload, dict):
        return False
    code = payload.get("Code")
    message = str(payload.get("Message") or "").lower()
    return code == _MS_REPO_NOT_FOUND_CODE or "record not found" in message


def _fetch_modelscope_inventory(config: UploadTargetConfig) -> dict[str, tuple[int, str]]:
    """Return {remote_path: (size, sha256_lower)} for files currently in the ModelScope repo."""
    kind_segment = "datasets" if config.repo_type == "dataset" else "models"
    url = (
        f"https://www.modelscope.cn/api/v1/{kind_segment}/{config.repo_id}"
        "/repo/files?Revision=master&Recursive=True"
    )
    headers = {
        "User-Agent": "shinsekai-tts-mirror",
        "Cache-Control": "no-cache",
    }
    if config.token:
        headers["Authorization"] = f"Bearer {config.token}"
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw_body = resp.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace") if exc.fp is not None else ""
        if exc.code == 404 and _is_modelscope_repo_not_found(body):
            return {}
        raise RuntimeError(
            f"Failed to query ModelScope inventory for {config.repo_id} "
            f"(HTTP {exc.code}): {body[:300]}"
        ) from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(
            f"Network error querying ModelScope inventory for {config.repo_id}: {exc}"
        ) from exc

    try:
        payload = json.loads(raw_body)
    except json.JSONDecodeError as exc:
        raise RuntimeError(
            f"Malformed JSON from ModelScope inventory API for {config.repo_id}: {exc}"
        ) from exc

    if not isinstance(payload, dict):
        raise RuntimeError(f"Unexpected ModelScope inventory payload type for {config.repo_id}")
    if payload.get("Success") is False:
        if _is_modelscope_repo_not_found(raw_body):
            return {}
        raise RuntimeError(
            f"ModelScope inventory API returned error for {config.repo_id}: "
            f"Code={payload.get('Code')} Message={payload.get('Message')}"
        )

    files = (payload.get("Data") or {}).get("Files") or []
    inventory: dict[str, tuple[int, str]] = {}
    for item in files:
        if not isinstance(item, dict):
            continue
        raw_path = str(item.get("Path") or item.get("Name") or "").lstrip("/")
        if not raw_path:
            continue
        size = int(item.get("Size") or 0)
        sha256 = str(item.get("Sha256") or "").strip().lower()
        inventory[raw_path] = (size, sha256)
    return inventory


def resolve_builtin_specs(
    kinds: Sequence[str],
    *,
    remote_prefix: str = "tts-bundles",
    manifest_path: Path | None = None,
) -> list[MirrorBundleSpec]:
    """Resolve built-in TTS bundle mirror specs from tts_bundle_manifest.json."""
    manifest = load_tts_bundle_manifest(manifest_path)
    clean_prefix = remote_prefix.strip().strip("/")
    specs: list[MirrorBundleSpec] = []
    for raw_kind in kinds:
        kind = raw_kind.strip()
        if not kind:
            continue
        if kind not in UPSTREAM_BUNDLE_SOURCES:
            supported = ", ".join(sorted(UPSTREAM_BUNDLE_SOURCES))
            raise ValueError(f"Unsupported bundle kind '{kind}'. Supported kinds: {supported}")
        entry = manifest.get(kind)
        if entry is None:
            raise ValueError(f"Bundle kind '{kind}' is missing from tts_bundle_manifest.json")
        remote_path = f"{clean_prefix}/{entry.filename}" if clean_prefix else entry.filename
        specs.append(
            MirrorBundleSpec(
                kind=kind,
                source_url=UPSTREAM_BUNDLE_SOURCES[kind],
                remote_path=remote_path,
                expected_size=entry.size,
                expected_sha256=entry.sha256.lower(),
            )
        )
    if not specs:
        raise ValueError("No bundle kinds specified for mirroring.")
    return specs


def resolve_custom_spec(
    *,
    source_url: str,
    remote_path: str,
    expected_sha256: str = "",
    expected_size: int | None = None,
) -> MirrorBundleSpec:
    """Validate and construct a custom single-file mirror spec."""
    clean_url = source_url.strip()
    clean_remote = remote_path.strip().lstrip("/")
    clean_sha = expected_sha256.strip().lower()
    if not clean_url:
        raise ValueError("custom source_url must be non-empty.")
    _validate_https_url(clean_url)
    if not clean_remote:
        raise ValueError("custom remote_path must be non-empty.")
    if clean_sha and not _SHA256_RE.fullmatch(clean_sha):
        raise ValueError(f"Invalid SHA-256 hex digest: {expected_sha256!r}")
    return MirrorBundleSpec(
        kind="custom",
        source_url=clean_url,
        remote_path=clean_remote,
        expected_size=expected_size,
        expected_sha256=clean_sha,
    )


def _emit_step_summary(
    repo_id: str,
    results: Sequence[MirrorItemResult],
    summary_path: Path | None,
) -> None:
    if summary_path is None:
        return
    lines = [
        f"## TTS Bundle Mirror to ModelScope (`{repo_id}`)",
        "",
        "| Kind | Remote Path | Status | Size (MiB) | SHA-256 | ModelScope URL |",
        "| --- | --- | --- | ---: | --- | --- |",
    ]
    for item in results:
        size_mib = f"{item.size_bytes / (1024 * 1024):.1f}"
        sha_short = f"`{item.sha256[:12]}...`" if item.sha256 else "-"
        lines.append(
            f"| `{item.kind}` | `{item.remote_path}` | {item.status} | {size_mib} | "
            f"{sha_short} | [download]({item.remote_url}) |"
        )
    summary_path.parent.mkdir(parents=True, exist_ok=True)
    with summary_path.open("a", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")


def mirror_bundles_to_modelscope(
    *,
    target: UploadTargetConfig,
    specs: Sequence[MirrorBundleSpec],
    force: bool = False,
    hf_token: str = "",
    summary_path: Path | None = None,
    download_fn: DownloadFileFn | None = None,
    upload_fn: ProviderUploadFn | None = None,
    inventory_fn: RemoteInventoryFn | None = None,
) -> list[MirrorItemResult]:
    """Sequentially download, verify, and upload each bundle spec to ModelScope."""
    if not target.configured:
        raise RuntimeError(f"ModelScope target is not configured: {target.missing_reason()}")

    downloader = download_fn or _default_download_file
    uploader = upload_fn or make_default_upload_fn()
    inventory_loader = inventory_fn or _fetch_modelscope_inventory
    remote_files = {} if force else inventory_loader(target)

    results: list[MirrorItemResult] = []
    for spec in specs:
        remote_url = build_remote_url(target, spec.remote_path)
        existing = remote_files.get(spec.remote_path)
        if (
            not force
            and existing is not None
            and spec.expected_sha256
            and existing[1] == spec.expected_sha256
            and (spec.expected_size is None or existing[0] == spec.expected_size)
        ):
            print(f"Skipping {spec.remote_path}: already present on ModelScope with matching SHA-256.")
            results.append(
                MirrorItemResult(
                    kind=spec.kind,
                    remote_path=spec.remote_path,
                    status="Skipped (already synced)",
                    size_bytes=existing[0],
                    sha256=existing[1],
                    remote_url=remote_url,
                )
            )
            continue

        with tempfile.TemporaryDirectory(prefix=f"shinsekai-mirror-{spec.kind}-") as tmp_dir:
            local_file = Path(tmp_dir) / Path(spec.remote_path).name
            print(f"Downloading {spec.kind} from {spec.source_url} ...")
            downloader(spec.source_url, local_file, hf_token)
            if not local_file.is_file():
                raise FileNotFoundError(f"Download did not create expected file: {local_file}")

            actual_size = local_file.stat().st_size
            if spec.expected_size is not None and actual_size != spec.expected_size:
                raise ValueError(
                    f"Size mismatch for {spec.remote_path}: expected {spec.expected_size}, got {actual_size}"
                )

            actual_sha256 = compute_sha256(local_file)
            if spec.expected_sha256 and actual_sha256 != spec.expected_sha256:
                raise ValueError(
                    f"SHA-256 mismatch for {spec.remote_path}: "
                    f"expected {spec.expected_sha256}, got {actual_sha256}"
                )

            print(f"Verified {spec.remote_path} ({actual_size} bytes, sha256={actual_sha256[:12]}...). Uploading...")
            uploaded_url = uploader(
                target,
                local_file,
                spec.remote_path,
                f"Mirror {spec.remote_path} ({spec.kind})",
            )
            results.append(
                MirrorItemResult(
                    kind=spec.kind,
                    remote_path=spec.remote_path,
                    status="Uploaded",
                    size_bytes=actual_size,
                    sha256=actual_sha256,
                    remote_url=uploaded_url,
                )
            )

    _emit_step_summary(target.repo_id, results, summary_path)
    return results


def _build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Mirror upstream TTS bundles to ModelScope.")
    parser.add_argument(
        "--modelscope-repo-id",
        default=os.environ.get("MODELSCOPE_TTS_REPO_ID") or os.environ.get("MODELSCOPE_PORTABLE_REPO_ID", ""),
        help="Target ModelScope repository ID (e.g. twillzxy/shinsekai-portable).",
    )
    parser.add_argument(
        "--modelscope-repo-type",
        default=os.environ.get("MODELSCOPE_TTS_REPO_TYPE") or os.environ.get("MODELSCOPE_PORTABLE_REPO_TYPE", "model"),
        choices=sorted(VALID_REPO_TYPES),
        help="Target ModelScope repository type (model or dataset).",
    )
    parser.add_argument(
        "--remote-prefix",
        default=os.environ.get("MODELSCOPE_TTS_REMOTE_PREFIX", "tts-bundles"),
        help="Subdirectory prefix inside the ModelScope repo for built-in bundles.",
    )
    parser.add_argument("--kinds", default="gptso,gptso50", help="Comma-separated built-in bundle kinds.")
    parser.add_argument("--force", action="store_true", help="Re-upload even when remote SHA-256 already matches.")
    parser.add_argument("--source-url", default="", help="Optional custom HTTPS source URL (overrides --kinds).")
    parser.add_argument("--remote-path", default="", help="Target repo path when --source-url is provided.")
    parser.add_argument("--expected-sha256", default="", help="Optional expected SHA-256 hex digest.")
    parser.add_argument("--expected-size", type=int, default=None, help="Optional expected byte size.")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_arg_parser()
    args = parser.parse_args(argv)

    target = UploadTargetConfig(
        provider="modelscope",
        enabled=True,
        token=os.environ.get("MODELSCOPE_TOKEN", ""),
        repo_id=args.modelscope_repo_id,
        repo_type=args.modelscope_repo_type,
    )

    if args.source_url.strip():
        specs = [
            resolve_custom_spec(
                source_url=args.source_url,
                remote_path=args.remote_path,
                expected_sha256=args.expected_sha256,
                expected_size=args.expected_size,
            )
        ]
    else:
        kinds = [item.strip() for item in args.kinds.split(",") if item.strip()]
        specs = resolve_builtin_specs(kinds, remote_prefix=args.remote_prefix)

    summary_env = os.environ.get("GITHUB_STEP_SUMMARY", "").strip()
    summary_path = Path(summary_env) if summary_env else None

    results = mirror_bundles_to_modelscope(
        target=target,
        specs=specs,
        force=args.force,
        hf_token=os.environ.get("HF_TOKEN", "").strip(),
        summary_path=summary_path,
    )
    for item in results:
        print(f"{item.remote_path}: {item.status} -> {item.remote_url}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
