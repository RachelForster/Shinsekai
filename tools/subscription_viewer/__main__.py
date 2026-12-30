"""Open the viewer: ``python -m tools.subscription_viewer``, or the packaged program."""

from __future__ import annotations

import ctypes
import os
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

from tools.subscription_viewer.server import ViewerServer

BROWSERS = ("Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe")
WINDOW = (
    "--window-size=1120,760", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--disable-sync", "--disable-background-networking", "--disable-features=msEdgeSidebarV2,Translate",
)  # fmt: skip


def _page() -> Path:
    bundled = getattr(sys, "_MEIPASS", None)
    if bundled:
        return Path(bundled) / "page"
    return Path(__file__).resolve().parents[2] / "dist/subscription-viewer/page"


def _browser() -> Path | None:
    folders = [os.environ.get(name) for name in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    found = (Path(folder) / browser for browser in BROWSERS for folder in folders if folder)
    return next((file for file in found if file.is_file()), None)


def main() -> int:
    if getattr(sys, "frozen", False) and os.name == "nt":
        # The packaged program's own library folder must not reach the agents it starts.
        ctypes.windll.kernel32.SetDllDirectoryW(None)
    browser = _browser()
    if browser is None:
        ctypes.windll.user32.MessageBoxW(0, "Microsoft Edge / Google Chrome?", "Subscription Viewer", 16)
        return 1
    server = ViewerServer(_page())
    threading.Thread(target=server.serve_forever, daemon=True).start()
    with tempfile.TemporaryDirectory(prefix="subscription-viewer-", ignore_cleanup_errors=True) as profile:
        # With a profile of its own the browser stays this process until its window is closed.
        subprocess.run([str(browser), f"--app={server.address}", f"--user-data-dir={profile}", *WINDOW], check=False)
    server.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
