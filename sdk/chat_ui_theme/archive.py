"""Archive packaging, extraction, and developer CLI for chat_ui themes."""

from __future__ import annotations

import argparse
import zipfile
from pathlib import Path
from typing import List, Optional

from .schema import MANIFEST_NAME
from .validator import validate_theme_dir


def pack_theme(theme_dir: Path, output_zip: Path) -> Path:
    """把一个主题目录打成 .zip（校验通过才打包）。"""
    theme_dir = Path(theme_dir)
    result = validate_theme_dir(theme_dir)
    if not result.ok:
        raise ValueError("主题校验失败:\n" + "\n".join(result.errors))
    output_zip = Path(output_zip)
    output_zip.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file in theme_dir.rglob("*"):
            if file.is_file():
                zf.write(file, file.relative_to(theme_dir).as_posix())
    return output_zip


def safe_extract(zip_path: Path, dest_dir: Path) -> Path:
    """zip-slip 安全解压到 ``dest_dir``，返回解压根目录。"""
    dest_dir = Path(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)
    dest_root = dest_dir.resolve()
    with zipfile.ZipFile(zip_path) as zf:
        for member in zf.namelist():
            target = (dest_dir / member).resolve()
            if not str(target).startswith(str(dest_root)):
                raise ValueError(f"非法压缩包条目（路径穿越）: {member}")
        zf.extractall(dest_dir)
    return dest_dir


def locate_manifest_root(extracted: Path) -> Optional[Path]:
    """在解压结果里定位 theme.json 所在目录（支持 zip 根或单层子目录）。"""
    extracted = Path(extracted)
    if (extracted / MANIFEST_NAME).is_file():
        return extracted
    subdirs = [c for c in extracted.iterdir() if c.is_dir()]
    if len(subdirs) == 1 and (subdirs[0] / MANIFEST_NAME).is_file():
        return subdirs[0]
    return None


def _main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m sdk.chat_ui_theme", description="chat_ui 主题工具")
    sub = parser.add_subparsers(dest="cmd", required=True)
    v = sub.add_parser("validate", help="校验主题目录")
    v.add_argument("dir")
    p = sub.add_parser("pack", help="打包主题目录为 zip")
    p.add_argument("dir")
    p.add_argument("-o", "--output", required=True)
    args = parser.parse_args(argv)

    if args.cmd == "validate":
        result = validate_theme_dir(Path(args.dir))
        for e in result.errors:
            print(f"[error] {e}")
        for w in result.warnings:
            print(f"[warn]  {w}")
        print("OK" if result.ok else "FAILED")
        return 0 if result.ok else 1
    out = pack_theme(Path(args.dir), Path(args.output))
    print(f"packed -> {out}")
    return 0
