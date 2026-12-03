"""Cross-compile Android arm64-v8a wheels for Chaquopy Python 3.13.

Builds ``pydantic-core`` and ``jiter`` with ``maturin`` against the Android NDK
and Chaquopy's ``libpython3.13.so`` so ``requirements-runtime-mobile-ai.txt``
resolves without missing native wheels.
"""

from __future__ import annotations

import argparse
import base64
import csv
import hashlib
import io
import os
import re
import shutil
import subprocess
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BUILD_ROOT = REPO_ROOT / ".tmp" / "android-wheel-build"
DEFAULT_OUT_DIR = REPO_ROOT / "wheels" / "android" / "arm64-v8a"
DEFAULT_INDEX_URL = "https://mirrors.aliyun.com/pypi/simple/"
TARGET_TRIPLE = "aarch64-linux-android"
ANDROID_API_LEVEL = "24"
ANDROID_PLATFORM_TAG = "android_24_arm64_v8a"


def _find_ndk_dir(explicit: str | None) -> Path:
    if explicit:
        path = Path(explicit)
        if path.is_dir():
            return path
        raise FileNotFoundError(f"Android NDK directory not found: {path}")
    for env_key in ("NDK_HOME", "ANDROID_NDK_HOME", "ANDROID_NDK_ROOT"):
        val = os.environ.get(env_key, "").strip()
        if val and Path(val).is_dir():
            return Path(val)
    sdk_root = Path(
        os.environ.get("ANDROID_HOME")
        or os.environ.get("ANDROID_SDK_ROOT")
        or Path.home() / "AppData" / "Local" / "Android" / "Sdk"
    )
    ndk_base = sdk_root / "ndk"
    candidates = sorted(ndk_base.iterdir()) if ndk_base.is_dir() else []
    if not candidates:
        raise FileNotFoundError(f"No Android NDK found under {ndk_base}")
    return candidates[-1]


def _find_libpython_dir(target_dir: Path) -> Path:
    for candidate in target_dir.rglob("libpython3.13.so"):
        return candidate.parent
    raise FileNotFoundError(
        f"libpython3.13.so not found under {target_dir}; download Chaquopy target zip first."
    )


def _write_pyo3_config(cfg_path: Path, lib_dir: Path, build_python: Path) -> None:
    content = "\n".join(
        [
            "implementation=CPython",
            "version=3.13",
            "shared=true",
            "abi3=false",
            "lib_name=python3.13",
            f"lib_dir={lib_dir.as_posix()}",
            f"executable={build_python.as_posix()}",
            "pointer_width=64",
            "build_flags=",
            "suppress_build_script_link_lines=false",
            "",
        ]
    )
    cfg_path.write_text(content, encoding="utf-8")


def _download_sdist(
    package_spec: str,
    *,
    sdist_dir: Path,
    index_url: str,
) -> Path:
    pkg_name, _, pkg_ver = package_spec.partition("==")
    pkg_slug = pkg_name.strip().lower().replace("_", "-")
    norm = pkg_slug.replace("-", "_")
    sdist_dir.mkdir(parents=True, exist_ok=True)
    for ext in (".tar.gz", ".zip"):
        cached = sdist_dir / f"{norm}-{pkg_ver}{ext}"
        if cached.is_file() and cached.stat().st_size > 0:
            return cached

    page_url = f"{index_url.rstrip('/')}/{pkg_slug}/"
    html = urllib.request.urlopen(page_url, timeout=30).read().decode("utf-8", "ignore")
    pattern = re.compile(
        rf'href=["\']([^"\']*?{re.escape(norm)}-{re.escape(pkg_ver)}\.(?:tar\.gz|zip))(?:#[^"\']*)?["\']',
        re.IGNORECASE,
    )
    match = pattern.search(html)
    if not match:
        raise FileNotFoundError(f"Sdist not found for {package_spec} at {page_url}")
    file_url = urllib.parse.urljoin(page_url, match.group(1))
    filename = file_url.rsplit("/", 1)[-1].split("#", 1)[0]
    dest = sdist_dir / filename
    tmp = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(file_url, timeout=60) as resp:
        tmp.write_bytes(resp.read())
    tmp.replace(dest)
    return dest


def _unpack_sdist(archive: Path, unpack_root: Path) -> Path:
    pkg_dir = unpack_root / archive.name.removesuffix(".tar.gz").removesuffix(".zip")
    if pkg_dir.exists():
        shutil.rmtree(pkg_dir)
    pkg_dir.mkdir(parents=True, exist_ok=True)
    shutil.unpack_archive(str(archive), str(pkg_dir))
    entries = [p for p in pkg_dir.iterdir() if p.is_dir()]
    return entries[0] if len(entries) == 1 else pkg_dir


def _sha256_record(data: bytes) -> str:
    digest = hashlib.sha256(data).digest()
    encoded = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return f"sha256={encoded}"


def _normalize_wheel_tag(wheel_path: Path) -> Path:
    parts = wheel_path.stem.split("-")
    if len(parts) < 5:
        return wheel_path
    py_tag, abi_tag = parts[-3], parts[-2]
    if abi_tag == "abi3":
        new_tag = f"{py_tag}-abi3-{ANDROID_PLATFORM_TAG}"
    else:
        new_tag = f"cp313-cp313-{ANDROID_PLATFORM_TAG}"
    new_name = "-".join([*parts[:-3], new_tag]) + ".whl"
    target_path = wheel_path.with_name(new_name)

    with zipfile.ZipFile(wheel_path, "r") as zin:
        entries = {name: zin.read(name) for name in zin.namelist()}

    bad_suffix = ".cpython-313-aarch64-android-android.so"
    good_suffix = ".cpython-313-aarch64-linux-android.so"
    renamed_files: dict[str, str] = {}
    for name in list(entries):
        if name.endswith(bad_suffix):
            fixed = name[: -len(bad_suffix)] + good_suffix
            entries[fixed] = entries.pop(name)
            renamed_files[name] = fixed

    if target_path == wheel_path and not renamed_files:
        return wheel_path

    tmp_path = wheel_path.with_suffix(".whl.tmp")
    wheel_meta_key = next(k for k in entries if k.endswith(".dist-info/WHEEL"))
    record_key = next(k for k in entries if k.endswith(".dist-info/RECORD"))

    wheel_lines = entries[wheel_meta_key].decode("utf-8").splitlines()
    filtered = [line for line in wheel_lines if not line.startswith("Tag: ")]
    filtered.append(f"Tag: {new_tag}")
    entries[wheel_meta_key] = ("\n".join(filtered) + "\n").encode("utf-8")

    rows: list[list[str]] = []
    reader = csv.reader(io.StringIO(entries[record_key].decode("utf-8")))
    for row in reader:
        if not row:
            continue
        name = renamed_files.get(row[0], row[0])
        if name == record_key:
            rows.append([name, "", ""])
        elif name in entries:
            data = entries[name]
            rows.append([name, _sha256_record(data), str(len(data))])
        else:
            rows.append([name, *row[1:]])

    buf = io.StringIO()
    csv.writer(buf, lineterminator="\n").writerows(rows)
    entries[record_key] = buf.getvalue().encode("utf-8")

    with zipfile.ZipFile(tmp_path, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        for name, data in entries.items():
            zout.writestr(name, data)

    wheel_path.unlink()
    tmp_path.replace(target_path)
    return target_path


def _build_wheel(
    src_dir: Path,
    *,
    build_python: Path,
    maturin_exe: Path,
    out_dir: Path,
    env: dict[str, str],
) -> Path:
    out_dir.mkdir(parents=True, exist_ok=True)
    before = set(out_dir.glob("*.whl"))
    cmd = [
        str(maturin_exe),
        "build",
        "--release",
        "--target",
        TARGET_TRIPLE,
        "--compatibility",
        "off",
        "--interpreter",
        str(build_python),
        "--out",
        str(out_dir),
    ]
    subprocess.run(cmd, cwd=src_dir, env=env, check=True)
    built = sorted(set(out_dir.glob("*.whl")) - before)
    if not built:
        raise FileNotFoundError(f"maturin did not produce a wheel in {out_dir}")
    return _normalize_wheel_tag(built[-1])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pydantic-core-version", default="2.27.1")
    parser.add_argument("--jiter-version", default="0.15.0")
    parser.add_argument("--index-url", default=DEFAULT_INDEX_URL)
    parser.add_argument("--build-root", type=Path, default=DEFAULT_BUILD_ROOT)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--ndk-dir", default=None)
    args = parser.parse_args()

    build_python = args.build_root / "venv" / "Scripts" / "python.exe"
    maturin_exe = args.build_root / "venv" / "Scripts" / "maturin.exe"
    if not maturin_exe.is_file():
        raise FileNotFoundError(f"maturin not found at {maturin_exe}")

    ndk_dir = _find_ndk_dir(args.ndk_dir)
    toolchain_bin = ndk_dir / "toolchains" / "llvm" / "prebuilt" / "windows-x86_64" / "bin"
    clang_cmd = toolchain_bin / f"{TARGET_TRIPLE}{ANDROID_API_LEVEL}-clang.cmd"
    llvm_ar = toolchain_bin / "llvm-ar.exe"
    if not clang_cmd.is_file():
        raise FileNotFoundError(f"NDK clang wrapper not found: {clang_cmd}")

    lib_dir = _find_libpython_dir(args.build_root / "target-arm64-v8a")
    pyo3_cfg = args.build_root / "pyo3-android-arm64.cfg"
    _write_pyo3_config(pyo3_cfg, lib_dir, build_python)

    cargo_bin = Path.home() / ".cargo" / "bin"
    env = os.environ.copy()
    env["PATH"] = (
        f"{build_python.parent}{os.pathsep}{cargo_bin}{os.pathsep}"
        f"{toolchain_bin}{os.pathsep}{env.get('PATH', '')}"
    )
    env["PYTHON"] = str(build_python)
    env["PYO3_CONFIG_FILE"] = str(pyo3_cfg)
    env["ANDROID_API_LEVEL"] = ANDROID_API_LEVEL
    env["CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER"] = str(clang_cmd)
    env["CC_aarch64_linux_android"] = str(clang_cmd)
    env["AR_aarch64_linux_android"] = str(llvm_ar)
    env["CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS"] = (
        f"-C link-arg=-Wl,-z,max-page-size=16384 "
        f"-C link-arg=-L{lib_dir.as_posix()} -C link-arg=-lpython3.13"
    )

    specs = [
        f"pydantic-core=={args.pydantic_core_version}",
        f"jiter=={args.jiter_version}",
    ]
    sdist_dir = args.build_root / "sdists"
    unpack_dir = args.build_root / "src"
    for spec in specs:
        archive = _download_sdist(
            spec,
            sdist_dir=sdist_dir,
            index_url=args.index_url,
        )
        src_dir = _unpack_sdist(archive, unpack_dir)
        wheel = _build_wheel(
            src_dir,
            build_python=build_python,
            maturin_exe=maturin_exe,
            out_dir=args.out_dir,
            env=env,
        )
        print(f"BUILT_WHEEL: {wheel}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
