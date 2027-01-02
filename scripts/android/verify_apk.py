"""Structural and signature verification for built Shinsekai Android APKs."""

from __future__ import annotations

import argparse
import io
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

REQUIRED_APK_ENTRIES = (
    "AndroidManifest.xml",
    "lib/arm64-v8a/libshinsekai_desktop.so",
    "lib/arm64-v8a/libpython3.13.so",
    "lib/arm64-v8a/libchaquopy_java.so",
    "assets/chaquopy/app.imy",
    "assets/chaquopy/build.json",
)
REQUIREMENTS_ARCHIVES = (
    "assets/chaquopy/requirements-common.imy",
    "assets/chaquopy/requirements-arm64-v8a.imy",
)
REQUIRED_WHEEL_BINARIES = (
    "pydantic_core/_pydantic_core.cpython-313-aarch64-linux-android.so",
    "jiter/jiter.cpython-313-aarch64-linux-android.so",
)


def _find_apksigner(explicit: Path | None) -> Path:
    if explicit is not None:
        if not explicit.is_file():
            raise FileNotFoundError(f"apksigner not found at {explicit}")
        return explicit

    exe_name = "apksigner.bat" if os.name == "nt" else "apksigner"
    for env_key in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
        sdk_root = os.environ.get(env_key, "").strip()
        if not sdk_root:
            continue
        build_tools_dir = Path(sdk_root) / "build-tools"
        if not build_tools_dir.is_dir():
            continue
        for version_dir in sorted(build_tools_dir.iterdir(), reverse=True):
            candidate = version_dir / exe_name
            if candidate.is_file():
                return candidate

    which_tool = shutil.which("apksigner")
    if which_tool:
        return Path(which_tool)
    raise FileNotFoundError(
        "apksigner not found; pass --apksigner or set ANDROID_HOME/ANDROID_SDK_ROOT."
    )


def verify_android_apk(
    apk_path: Path,
    *,
    require_signed: bool = False,
    apksigner_path: Path | None = None,
) -> dict[str, object]:
    """Verify embedded Rust/Chaquopy assets and optionally verify APK signature."""
    if not apk_path.is_file():
        raise FileNotFoundError(f"APK file not found: {apk_path}")
    size_bytes = apk_path.stat().st_size
    if size_bytes <= 0:
        raise ValueError(f"APK file is empty: {apk_path}")
    if require_signed and apk_path.name.endswith("-unsigned.apk"):
        raise ValueError(f"Refusing unsigned APK: {apk_path.name}")

    with zipfile.ZipFile(apk_path, "r") as apk_zip:
        apk_entries = set(apk_zip.namelist())
        missing_entries = [
            entry for entry in REQUIRED_APK_ENTRIES if entry not in apk_entries
        ]
        if missing_entries:
            raise ValueError(
                f"APK is missing required entries: {', '.join(missing_entries)}"
            )

        with zipfile.ZipFile(
            io.BytesIO(apk_zip.read("assets/chaquopy/app.imy")), "r"
        ) as app_zip:
            app_entries = set(app_zip.namelist())

        if (
            "mobile_bridge.pyc" not in app_entries
            and "mobile_bridge.py" not in app_entries
        ):
            raise ValueError("app.imy is missing mobile_bridge module")
        if (
            "frontend_bridge_core/mobile_server.pyc" not in app_entries
            and "frontend_bridge_core/mobile_server.py" not in app_entries
        ):
            raise ValueError(
                "app.imy is missing frontend_bridge_core/mobile_server module"
            )
        if "assets/system/workflow/headless.yaml" not in app_entries:
            raise ValueError(
                "app.imy is missing assets/system/workflow/headless.yaml"
            )
        if "VERSION" not in app_entries:
            raise ValueError("app.imy is missing VERSION")

        present_req_archives = [
            name for name in REQUIREMENTS_ARCHIVES if name in apk_entries
        ]
        if not present_req_archives:
            raise ValueError(
                "APK is missing Chaquopy requirements archives "
                f"({', '.join(REQUIREMENTS_ARCHIVES)})"
            )

        wheel_entries: set[str] = set()
        for archive_name in present_req_archives:
            with zipfile.ZipFile(io.BytesIO(apk_zip.read(archive_name)), "r") as req_zip:
                wheel_entries.update(req_zip.namelist())

        missing_wheels = [
            binary for binary in REQUIRED_WHEEL_BINARIES if binary not in wheel_entries
        ]
        if missing_wheels:
            raise ValueError(
                "Chaquopy requirements archive is missing Android arm64 native wheels: "
                + ", ".join(missing_wheels)
            )

    signed_verified = False
    if require_signed:
        apksigner = _find_apksigner(apksigner_path)
        proc = subprocess.run(
            [str(apksigner), "verify", "--verbose", str(apk_path)],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0:
            detail = (proc.stderr or proc.stdout).strip()
            raise RuntimeError(
                f"apksigner verification failed for {apk_path.name}: {detail}"
            )
        signed_verified = True

    return {
        "apk": str(apk_path),
        "size_bytes": size_bytes,
        "checked_entries": list(REQUIRED_APK_ENTRIES),
        "python_wheels": list(REQUIRED_WHEEL_BINARIES),
        "signed_verified": signed_verified,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apk", type=Path, required=True)
    parser.add_argument("--require-signed", action="store_true")
    parser.add_argument("--apksigner", type=Path, default=None)
    args = parser.parse_args(argv)

    try:
        summary = verify_android_apk(
            args.apk,
            require_signed=args.require_signed,
            apksigner_path=args.apksigner,
        )
    except Exception as exc:
        print(f"APK verification failed: {exc}", file=sys.stderr)
        return 1

    size_mb = int(summary["size_bytes"]) / (1024 * 1024)
    print(
        f"Verified APK {Path(str(summary['apk'])).name} "
        f"({size_mb:.2f} MiB, signed_verified={summary['signed_verified']})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
