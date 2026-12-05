"""Resilient Chaquopy target artifact lookup and HTTP retry helpers."""

from __future__ import annotations

import email.utils
import math
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections.abc import Callable, Mapping
from datetime import datetime, timezone
from pathlib import Path

USER_AGENT = "Shinsekai-Android-Wheel-Builder/1.0"
DEFAULT_CHAQUOPY_MAVEN_BASE = "https://repo.maven.apache.org/maven2"
GOOGLE_MAVEN_CENTRAL_MIRROR = "https://maven-central.storage-download.googleapis.com/maven2"
DEFAULT_CHAQUOPY_MAVEN_BASES = (
    GOOGLE_MAVEN_CENTRAL_MIRROR,
    "https://repo1.maven.org/maven2",
    DEFAULT_CHAQUOPY_MAVEN_BASE,
)
RETRYABLE_HTTP_STATUS_CODES = frozenset({429, 500, 502, 503, 504})
MAX_RETRY_AFTER_SECONDS = 30.0
_URL_RE = re.compile(r"https?://[^\s'\"<>]+")
_FALLBACK_CRED_RE = re.compile(r"^(?P<scheme>[a-zA-Z][a-zA-Z0-9+.-]*://)[^/@?#]+@")


def redact_url(url: str) -> str:
    """Strip userinfo, query parameters, and fragments from a URL before logging."""
    try:
        parts = urllib.parse.urlsplit(url)
        if not parts.scheme or not parts.netloc:
            return url.split("?", 1)[0].split("#", 1)[0]
        host = parts.hostname or ""
        if ":" in host and not host.startswith("["):
            host = f"[{host}]"
        port = parts.port
        if host:
            safe_netloc = f"{host}:{port}" if port is not None else host
        else:
            safe_netloc = parts.netloc.rsplit("@", 1)[-1]
        return urllib.parse.urlunsplit((parts.scheme, safe_netloc, parts.path, "", ""))
    except ValueError:
        stripped = _FALLBACK_CRED_RE.sub(r"\g<scheme>", url)
        return stripped.split("?", 1)[0].split("#", 1)[0]


def _sanitize_error_text(exc: BaseException, *, raw_url: str, safe_url: str) -> str:
    """Redact raw URLs, credentials, and query strings inside exception text."""
    text = str(exc)
    if raw_url:
        text = text.replace(raw_url, safe_url)
    return _URL_RE.sub(lambda match: redact_url(match.group(0)), text)


def _parse_retry_after(headers: object) -> float | None:
    """Parse numeric or HTTP-date Retry-After header values into bounded seconds."""
    if headers is None:
        return None

    raw_value: object = None
    if hasattr(headers, "get"):
        raw_value = headers.get("Retry-After")
    if raw_value is None and isinstance(headers, Mapping):
        for key, value in headers.items():
            if str(key).lower() == "retry-after":
                raw_value = value
                break
    if raw_value is None:
        return None

    text = str(raw_value).strip()
    if not text:
        return None

    try:
        seconds = float(text)
    except ValueError:
        try:
            retry_dt = email.utils.parsedate_to_datetime(text)
        except (TypeError, ValueError):
            return None
        if retry_dt.tzinfo is None:
            retry_dt = retry_dt.replace(tzinfo=timezone.utc)
        seconds = (retry_dt - datetime.now(timezone.utc)).total_seconds()

    if not math.isfinite(seconds):
        return None
    return max(0.0, min(seconds, MAX_RETRY_AFTER_SECONDS))


def http_read(
    url: str,
    *,
    timeout: int = 30,
    retries: int = 3,
    backoff_seconds: float = 1.5,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> bytes:
    """Fetch URL bytes with retry/backoff for transient rate-limit and server errors."""
    attempts = max(1, retries)
    safe_url = redact_url(url)
    for attempt in range(attempts):
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(request, timeout=timeout) as resp:
                return resp.read()
        except urllib.error.HTTPError as exc:
            if safe_url != url:
                exc.filename = safe_url
            if exc.code not in RETRYABLE_HTTP_STATUS_CODES or attempt >= attempts - 1:
                raise
            delay = _parse_retry_after(exc.headers)
            if delay is None:
                delay = min(backoff_seconds * (2**attempt), MAX_RETRY_AFTER_SECONDS)
            print(
                f"HTTP {exc.code} fetching {safe_url}; retrying in {delay:.1f}s "
                f"(attempt {attempt + 1}/{attempts})...",
                file=sys.stderr,
            )
            sleep_fn(delay)
        except (urllib.error.URLError, TimeoutError) as exc:
            if attempt >= attempts - 1:
                raise
            delay = min(backoff_seconds * (2**attempt), MAX_RETRY_AFTER_SECONDS)
            detail = _sanitize_error_text(exc, raw_url=url, safe_url=safe_url)
            print(
                f"Network error fetching {safe_url} ({detail}); retrying in {delay:.1f}s "
                f"(attempt {attempt + 1}/{attempts})...",
                file=sys.stderr,
            )
            sleep_fn(delay)

    raise RuntimeError(f"Unreachable retry loop termination for {safe_url}")


def chaquopy_target_url(
    target_version: str,
    maven_base: str = DEFAULT_CHAQUOPY_MAVEN_BASE,
) -> str:
    """Build the Maven coordinate URL for the arm64-v8a Chaquopy target archive."""
    return (
        f"{maven_base.rstrip('/')}/com/chaquo/python/target/"
        f"{target_version}/target-{target_version}-arm64-v8a.zip"
    )


def resolve_chaquopy_maven_bases(maven_base: str | None = None) -> tuple[str, ...]:
    """Return ordered Maven Central mirrors, prioritizing custom overrides and Google GCS mirror."""
    normalized = (maven_base or "").strip().rstrip("/")
    if normalized and normalized != DEFAULT_CHAQUOPY_MAVEN_BASE:
        candidates = (normalized, *DEFAULT_CHAQUOPY_MAVEN_BASES)
    else:
        candidates = DEFAULT_CHAQUOPY_MAVEN_BASES

    ordered: list[str] = []
    for candidate in candidates:
        clean = candidate.strip().rstrip("/")
        if clean and clean not in ordered:
            ordered.append(clean)
    return tuple(ordered)


def find_libpython_dir(target_dir: Path) -> Path:
    """Locate the directory containing libpython3.13.so inside an extracted target tree."""
    for candidate in target_dir.rglob("libpython3.13.so"):
        return candidate.parent
    raise FileNotFoundError(
        f"libpython3.13.so not found under {target_dir}; download Chaquopy target zip first."
    )


def safe_extract_zip(archive_path: Path, dest_dir: Path) -> None:
    """Extract a zip archive while rejecting path-traversal entries."""
    resolved_dest = dest_dir.resolve()
    with zipfile.ZipFile(archive_path, "r") as zf:
        for member in zf.infolist():
            member_path = (resolved_dest / member.filename).resolve()
            if resolved_dest != member_path and resolved_dest not in member_path.parents:
                raise ValueError(f"Unsafe zip entry path: {member.filename}")
        zf.extractall(resolved_dest)


def find_gradle_cached_target_zip(
    target_version: str,
    *,
    gradle_user_home: Path | None = None,
) -> Path | None:
    """Find a valid Chaquopy target archive already cached by Gradle."""
    if gradle_user_home is not None:
        home_dir = gradle_user_home
    else:
        env_home = os.environ.get("GRADLE_USER_HOME", "").strip()
        home_dir = Path(env_home) if env_home else Path.home() / ".gradle"

    target_cache = (
        home_dir
        / "caches"
        / "modules-2"
        / "files-2.1"
        / "com.chaquo.python"
        / "target"
        / target_version
    )
    if not target_cache.is_dir():
        return None

    expected_name = f"target-{target_version}-arm64-v8a.zip"
    for candidate in sorted(target_cache.rglob(expected_name)):
        if candidate.is_file() and candidate.stat().st_size > 0 and zipfile.is_zipfile(candidate):
            return candidate
    return None


def ensure_chaquopy_target(
    target_dir: Path,
    *,
    target_version: str,
    maven_base: str | None = None,
    gradle_user_home: Path | None = None,
    read_fn: Callable[..., bytes] | None = None,
) -> Path:
    """Ensure the Chaquopy arm64-v8a target is available locally and return its lib dir."""
    try:
        return find_libpython_dir(target_dir)
    except FileNotFoundError:
        pass

    target_dir.mkdir(parents=True, exist_ok=True)
    zip_path = target_dir / f"target-{target_version}-arm64-v8a.zip"

    if not zip_path.is_file() or zip_path.stat().st_size == 0 or not zipfile.is_zipfile(zip_path):
        cached_zip = find_gradle_cached_target_zip(
            target_version,
            gradle_user_home=gradle_user_home,
        )
        tmp_path = zip_path.with_suffix(".zip.part")
        if cached_zip is not None:
            try:
                shutil.copyfile(cached_zip, tmp_path)
                tmp_path.replace(zip_path)
            except Exception:
                tmp_path.unlink(missing_ok=True)
                raise
        else:
            errors: list[str] = []
            last_exc: Exception | None = None
            for base in resolve_chaquopy_maven_bases(maven_base):
                url = chaquopy_target_url(target_version, base)
                safe_url = redact_url(url)
                try:
                    if read_fn is None:
                        payload = http_read(url, timeout=120, retries=2, backoff_seconds=2.0)
                    else:
                        payload = read_fn(url)
                    tmp_path.write_bytes(payload)
                    if not zipfile.is_zipfile(tmp_path):
                        raise ValueError(f"Downloaded archive from {safe_url} is not a valid zip")
                    tmp_path.replace(zip_path)
                    break
                except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, ValueError) as exc:
                    tmp_path.unlink(missing_ok=True)
                    last_exc = exc
                    detail = _sanitize_error_text(exc, raw_url=url, safe_url=safe_url)
                    errors.append(f"{safe_url}: {detail}")
                    print(
                        f"Warning: failed to download Chaquopy target from {safe_url}: {detail}",
                        file=sys.stderr,
                    )
            else:
                raise RuntimeError(
                    f"Failed to download Chaquopy target {target_version} from all Maven mirrors: "
                    + "; ".join(errors)
                ) from last_exc

    safe_extract_zip(zip_path, target_dir)
    return find_libpython_dir(target_dir)
