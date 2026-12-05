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
import sys
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_BUILD_ROOT = REPO_ROOT / ".tmp" / "android-wheel-build"
DEFAULT_OUT_DIR = REPO_ROOT / "wheels" / "android" / "arm64-v8a"
DEFAULT_INDEX_URL = os.environ.get("PIP_INDEX_URL") or "https://pypi.org/simple/"
DEFAULT_CHAQUOPY_TARGET_VERSION = "3.13.9-0"
DEFAULT_CHAQUOPY_MAVEN_BASE = "https://repo.maven.apache.org/maven2"
TARGET_TRIPLE = "aarch64-linux-android"
ANDROID_API_LEVEL = "24"
ANDROID_PLATFORM_TAG = "android_24_arm64_v8a"
USER_AGENT = "Shinsekai-Android-Wheel-Builder/1.0"
GOOD_EXT_SUFFIX = ".cpython-313-aarch64-linux-android.so"
EXT_SUFFIX_RE = re.compile(r"\.cpython-313-[^/]+\.so$")


def _http_read(url: str, *, timeout: int = 30) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=timeout) as resp:
        return resp.read()


def _chaquopy_target_url(
    target_version: str,
    maven_base: str = DEFAULT_CHAQUOPY_MAVEN_BASE,
) -> str:
    return (
        f"{maven_base.rstrip('/')}/com/chaquo/python/target/"
        f"{target_version}/target-{target_version}-arm64-v8a.zip"
    )


def _host_ndk_toolchain_paths(
    ndk_dir: Path,
    platform_name: str | None = None,
) -> tuple[Path, Path, Path]:
    plat = (platform_name or sys.platform).lower()
    if plat.startswith("win") or plat == "nt":
        prebuilt = "windows-x86_64"
        clang_name = f"{TARGET_TRIPLE}{ANDROID_API_LEVEL}-clang.cmd"
        ar_name = "llvm-ar.exe"
    elif plat.startswith("linux"):
        prebuilt = "linux-x86_64"
        clang_name = f"{TARGET_TRIPLE}{ANDROID_API_LEVEL}-clang"
        ar_name = "llvm-ar"
    elif plat.startswith("darwin"):
        prebuilt = "darwin-x86_64"
        clang_name = f"{TARGET_TRIPLE}{ANDROID_API_LEVEL}-clang"
        ar_name = "llvm-ar"
    else:
        raise RuntimeError(f"Unsupported host platform for Android NDK: {plat}")

    toolchain_bin = ndk_dir / "toolchains" / "llvm" / "prebuilt" / prebuilt / "bin"
    return toolchain_bin, toolchain_bin / clang_name, toolchain_bin / ar_name


def _default_sdk_candidates() -> list[Path]:
    candidates: list[Path] = []
    for env_key in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
        val = os.environ.get(env_key, "").strip()
        if val:
            candidates.append(Path(val))
    if os.name == "nt":
        candidates.append(Path.home() / "AppData" / "Local" / "Android" / "Sdk")
    elif sys.platform == "darwin":
        candidates.append(Path.home() / "Library" / "Android" / "sdk")
    else:
        candidates.append(Path.home() / "Android" / "Sdk")
        candidates.append(Path("/usr/local/lib/android/sdk"))
    return candidates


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

    searched: list[Path] = []
    for sdk_root in _default_sdk_candidates():
        ndk_base = sdk_root / "ndk"
        searched.append(ndk_base)
        candidates = sorted(p for p in ndk_base.iterdir() if p.is_dir()) if ndk_base.is_dir() else []
        if candidates:
            return candidates[-1]
    raise FileNotFoundError(f"No Android NDK found under {[str(p) for p in searched]}")


def _resolve_build_tools(
    build_root: Path,
    build_python: str | None,
    maturin: str | None,
) -> tuple[Path, Path]:
    scripts_dir = build_root / "venv" / ("Scripts" if os.name == "nt" else "bin")

    if build_python:
        py_path = Path(build_python)
        if not py_path.is_file():
            raise FileNotFoundError(f"build python not found at {py_path}")
    else:
        py_candidates = (
            [scripts_dir / "python.exe"]
            if os.name == "nt"
            else [scripts_dir / "python3", scripts_dir / "python"]
        )
        py_path = next((p for p in py_candidates if p.is_file()), Path(sys.executable))

    if maturin:
        maturin_path = Path(maturin)
        if not maturin_path.is_file():
            raise FileNotFoundError(f"maturin not found at {maturin_path}")
    else:
        venv_maturin = scripts_dir / ("maturin.exe" if os.name == "nt" else "maturin")
        if venv_maturin.is_file():
            maturin_path = venv_maturin
        else:
            which_maturin = shutil.which("maturin")
            if not which_maturin:
                raise FileNotFoundError(
                    f"maturin not found at {venv_maturin} or in PATH"
                )
            maturin_path = Path(which_maturin)

    return py_path, maturin_path


def _find_libpython_dir(target_dir: Path) -> Path:
    for candidate in target_dir.rglob("libpython3.13.so"):
        return candidate.parent
    raise FileNotFoundError(
        f"libpython3.13.so not found under {target_dir}; download Chaquopy target zip first."
    )


def _safe_extract_zip(archive_path: Path, dest_dir: Path) -> None:
    resolved_dest = dest_dir.resolve()
    with zipfile.ZipFile(archive_path, "r") as zf:
        for member in zf.infolist():
            member_path = (resolved_dest / member.filename).resolve()
            if resolved_dest != member_path and resolved_dest not in member_path.parents:
                raise ValueError(f"Unsafe zip entry path: {member.filename}")
        zf.extractall(resolved_dest)


def _ensure_chaquopy_target(
    target_dir: Path,
    *,
    target_version: str,
    maven_base: str,
) -> Path:
    try:
        return _find_libpython_dir(target_dir)
    except FileNotFoundError:
        pass

    target_dir.mkdir(parents=True, exist_ok=True)
    zip_path = target_dir / f"target-{target_version}-arm64-v8a.zip"
    if not zip_path.is_file() or zip_path.stat().st_size == 0:
        url = _chaquopy_target_url(target_version, maven_base)
        tmp_path = zip_path.with_suffix(".zip.part")
        tmp_path.write_bytes(_http_read(url, timeout=120))
        tmp_path.replace(zip_path)
    _safe_extract_zip(zip_path, target_dir)
    return _find_libpython_dir(target_dir)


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
    html = _http_read(page_url, timeout=30).decode("utf-8", "ignore")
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
    tmp.write_bytes(_http_read(file_url, timeout=60))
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

    renamed_files: dict[str, str] = {}
    for name in list(entries):
        if EXT_SUFFIX_RE.search(name) and not name.endswith(GOOD_EXT_SUFFIX):
            fixed = EXT_SUFFIX_RE.sub(GOOD_EXT_SUFFIX, name)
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

    if target_path != wheel_path:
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


def _find_cached_wheel(out_dir: Path, package_spec: str) -> Path | None:
    if not out_dir.is_dir():
        return None
    pkg_name, _, pkg_ver = package_spec.partition("==")
    norm = pkg_name.strip().lower().replace("-", "_").replace(".", "_")
    matches = sorted(out_dir.glob(f"{norm}-{pkg_ver}-*-{ANDROID_PLATFORM_TAG}.whl"))
    return matches[0] if matches else None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pydantic-core-version", default="2.27.1")
    parser.add_argument("--jiter-version", default="0.15.0")
    parser.add_argument("--index-url", default=DEFAULT_INDEX_URL)
    parser.add_argument("--build-root", type=Path, default=DEFAULT_BUILD_ROOT)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--ndk-dir", default=None)
    parser.add_argument("--build-python", default=None)
    parser.add_argument("--maturin", default=None)
    parser.add_argument(
        "--chaquopy-target-version", default=DEFAULT_CHAQUOPY_TARGET_VERSION
    )
    parser.add_argument("--chaquopy-maven-base", default=DEFAULT_CHAQUOPY_MAVEN_BASE)
    parser.add_argument("--skip-existing", action="store_true")
    args = parser.parse_args()

    specs = [
        f"pydantic-core=={args.pydantic_core_version}",
        f"jiter=={args.jiter_version}",
    ]
    pending_specs: list[str] = []
    for spec in specs:
        if args.skip_existing:
            cached = _find_cached_wheel(args.out_dir, spec)
            if cached is not None:
                print(f"CACHED_WHEEL: {cached}")
                continue
        pending_specs.append(spec)

    if not pending_specs:
        return 0

    build_python, maturin_exe = _resolve_build_tools(
        args.build_root,
        args.build_python,
        args.maturin,
    )
    ndk_dir = _find_ndk_dir(args.ndk_dir)
    toolchain_bin, clang_cmd, llvm_ar = _host_ndk_toolchain_paths(ndk_dir)
    if not clang_cmd.is_file():
        raise FileNotFoundError(f"NDK clang wrapper not found: {clang_cmd}")
    if not llvm_ar.is_file():
        raise FileNotFoundError(f"NDK llvm-ar not found: {llvm_ar}")

    lib_dir = _ensure_chaquopy_target(
        args.build_root / "target-arm64-v8a",
        target_version=args.chaquopy_target_version,
        maven_base=args.chaquopy_maven_base,
    )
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

    sdist_dir = args.build_root / "sdists"
    unpack_dir = args.build_root / "src"
    for spec in pending_specs:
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
