"""Build the viewer into one program file: ``python -m tools.subscription_viewer.build [name]``.

Needs PyInstaller and the frontend's installed packages. The result is ``dist/<name>.exe``.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "dist/subscription-viewer"


def main(arguments: list[str]) -> int:
    name = arguments[0] if arguments else "SubscriptionViewer"
    vite = shutil.which("vite", path=str(ROOT / "frontend/node_modules/.bin"))
    if vite is None:
        print("The frontend packages are not installed: run pnpm install in frontend/.", file=sys.stderr)
        return 1
    subprocess.run([vite, "build", "--config", "vite.subscription-viewer.config.ts"], cwd=ROOT / "frontend", check=True)
    WORK.mkdir(parents=True, exist_ok=True)
    start = WORK / "start.py"
    start.write_text("from tools.subscription_viewer.__main__ import main\n\nmain()\n", encoding="utf-8")
    command = [
        *(sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onefile", "--windowed"),
        *("--name", name),
        *("--paths", str(ROOT)),
        *("--add-data", f"{WORK / 'page'}{os.pathsep}page"),
        *("--icon", str(ROOT / "frontend/src-tauri/icons/icon.ico")),
        *("--collect-data", "tzdata"),
        *("--distpath", str(ROOT / "dist")),
        *("--workpath", str(WORK / "work")),
        *("--specpath", str(WORK)),
        str(start),
    ]
    return subprocess.run(command, cwd=ROOT, check=False).returncode


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
