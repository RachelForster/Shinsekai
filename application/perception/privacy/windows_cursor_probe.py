"""Windows pointer, UI Automation selection, and screen-patch probe for the cursor reader."""

from __future__ import annotations

import base64
import io
import logging
import os
import sys
import time
from typing import Any, Literal

from application.perception.cursor_reader import CursorPatch, CursorSample, clean_probe_text
from core.perception.models import PerceptionFrame, ScreenOcrScope

logger = logging.getLogger(__name__)

if sys.platform == "win32":
    import ctypes
    import ctypes.wintypes as wt

    _VK_LBUTTON = 0x01
    _GA_ROOT = 2
    _TH32CS_SNAPPROCESS = 0x00000002
    _UIA_TEXT_PATTERN_ID = 10014
    _UIA_TEXT_PATTERN2_ID = 10024

    class _GUID(ctypes.Structure):
        _fields_ = [
            ("Data1", wt.DWORD),
            ("Data2", wt.WORD),
            ("Data3", wt.WORD),
            ("Data4", ctypes.c_ubyte * 8),
        ]

        @classmethod
        def from_str(cls, text: str) -> "_GUID":
            guid = cls()
            ctypes.windll.ole32.IIDFromString(ctypes.c_wchar_p(text), ctypes.byref(guid))
            return guid

    class _PROCESSENTRY32W(ctypes.Structure):
        _fields_ = [
            ("dwSize", wt.DWORD),
            ("cntUsage", wt.DWORD),
            ("th32ProcessID", wt.DWORD),
            ("th32DefaultHeapID", ctypes.c_size_t),
            ("th32ModuleID", wt.DWORD),
            ("cntThreads", wt.DWORD),
            ("th32ParentProcessID", wt.DWORD),
            ("pcPriClassBase", wt.LONG),
            ("dwFlags", wt.DWORD),
            ("szExeFile", wt.WCHAR * 260),
        ]

    def discover_self_pids() -> frozenset[int]:
        own_pid = os.getpid()
        pids = {own_pid}
        try:
            kernel32 = ctypes.windll.kernel32
            snap = kernel32.CreateToolhelp32Snapshot(_TH32CS_SNAPPROCESS, 0)
            if snap in (-1, ctypes.c_void_p(-1).value, 0):
                return frozenset(pids)
            try:
                table: dict[int, tuple[int, str]] = {}
                entry = _PROCESSENTRY32W()
                entry.dwSize = ctypes.sizeof(_PROCESSENTRY32W)
                ok = kernel32.Process32FirstW(snap, ctypes.byref(entry))
                while ok:
                    table[int(entry.th32ProcessID)] = (
                        int(entry.th32ParentProcessID),
                        str(entry.szExeFile or "").casefold(),
                    )
                    ok = kernel32.Process32NextW(snap, ctypes.byref(entry))
                cur = own_pid
                for _ in range(3):
                    info = table.get(cur)
                    if info is None:
                        break
                    ppid, _ = info
                    parent_info = table.get(ppid)
                    if parent_info is None:
                        break
                    _, parent_exe = parent_info
                    if "shinsekai" in parent_exe:
                        pids.add(ppid)
                    cur = ppid
            finally:
                kernel32.CloseHandle(snap)
        except Exception:
            pass
        return frozenset(pids)

    def _vcall(ptr: ctypes.c_void_p, idx: int, restype: Any, *argtypes: Any) -> Any:
        vtbl = ctypes.cast(ptr, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
        return ctypes.WINFUNCTYPE(restype, ctypes.c_void_p, *argtypes)(vtbl[idx])

    def _com_release(ptr: ctypes.c_void_p | None) -> None:
        if ptr is not None and ptr.value:
            try:
                _vcall(ptr, 2, ctypes.c_ulong)(ptr)
            except Exception:
                pass
            ptr.value = None

    class WindowsCursorProbe:
        """Low-latency Windows cursor tracker, UIA selection reader, and native-DPI patch grabber."""

        def __init__(self) -> None:
            self._user32 = ctypes.windll.user32
            self._ole32 = ctypes.windll.ole32
            self._oleaut32 = ctypes.windll.oleaut32
            self._ignored_pids = discover_self_pids()
            self._uia: ctypes.c_void_p | None = None
            self._walker: ctypes.c_void_p | None = None
            self._uia_failed: bool = False
            self._cached_hwnd: int = 0
            self._cached_is_self: bool = False

            try:
                self._user32.WindowFromPoint.argtypes = [wt.POINT]
                self._user32.WindowFromPoint.restype = wt.HWND
                self._user32.GetAncestor.argtypes = [wt.HWND, wt.UINT]
                self._user32.GetAncestor.restype = wt.HWND
            except Exception:
                pass

        def prepare_thread(self) -> None:
            try:
                set_dpi = self._user32.SetThreadDpiAwarenessContext
                set_dpi.argtypes = [ctypes.c_void_p]
                set_dpi.restype = ctypes.c_void_p
                set_dpi(ctypes.c_void_p(-4))  # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
            except Exception:
                pass
            try:
                self._ole32.CoInitializeEx(None, 0)
            except Exception:
                pass

        def _is_self_window(self, x: int, y: int) -> bool:
            try:
                hwnd = self._user32.WindowFromPoint(wt.POINT(x, y))
                if not hwnd:
                    return False
                root = self._user32.GetAncestor(hwnd, _GA_ROOT) or hwnd
                root_id = int(root)
                if root_id == self._cached_hwnd:
                    return self._cached_is_self
                pid = wt.DWORD(0)
                self._user32.GetWindowThreadProcessId(root, ctypes.byref(pid))
                is_self = int(pid.value) in self._ignored_pids
                if not is_self:
                    buf = ctypes.create_unicode_buffer(96)
                    if self._user32.GetWindowTextW(root, buf, 96) > 0:
                        is_self = buf.value.strip().casefold() == "shinsekai"
                self._cached_hwnd = root_id
                self._cached_is_self = is_self
                return is_self
            except Exception:
                return False

        def sample(self) -> CursorSample | None:
            pt = wt.POINT()
            ok = bool(self._user32.GetCursorPos(ctypes.byref(pt)))
            if not ok:
                try:
                    ok = bool(self._user32.GetPhysicalCursorPos(ctypes.byref(pt)))
                except Exception:
                    ok = False
            if not ok:
                return None
            left_down = (self._user32.GetAsyncKeyState(_VK_LBUTTON) & 0x8000) != 0
            over_self = self._is_self_window(int(pt.x), int(pt.y))
            return CursorSample(
                x=int(pt.x),
                y=int(pt.y),
                left_down=left_down,
                over_self_window=over_self,
            )

        def _ensure_uia(self) -> bool:
            if self._uia is not None and self._uia.value:
                return True
            if self._uia_failed:
                return False
            try:
                clsid = _GUID.from_str("{FF48DBA4-60EF-4201-AA87-54103EEF594E}")
                iid = _GUID.from_str("{30CBE57D-D9D0-452A-AB13-7AC5AC4825EE}")
                uia = ctypes.c_void_p()
                hr = self._ole32.CoCreateInstance(
                    ctypes.byref(clsid), None, 1, ctypes.byref(iid), ctypes.byref(uia)
                )
                if hr != 0 or not uia.value:
                    self._uia_failed = True
                    return False
                walker = ctypes.c_void_p()
                _vcall(uia, 14, ctypes.c_long, ctypes.POINTER(ctypes.c_void_p))(
                    uia, ctypes.byref(walker)
                )
                self._uia = uia
                self._walker = walker if walker.value else None
                return True
            except Exception:
                self._uia_failed = True
                return False

        def _extract_selection_from_pattern(self, pat: ctypes.c_void_p) -> str:
            arr = ctypes.c_void_p()
            try:
                hr = _vcall(pat, 5, ctypes.c_long, ctypes.POINTER(ctypes.c_void_p))(
                    pat, ctypes.byref(arr)
                )
                if hr != 0 or not arr.value:
                    return ""
                count = ctypes.c_int(0)
                _vcall(arr, 3, ctypes.c_long, ctypes.POINTER(ctypes.c_int))(
                    arr, ctypes.byref(count)
                )
                pieces: list[str] = []
                for idx in range(min(max(0, int(count.value)), 3)):
                    rng = ctypes.c_void_p()
                    bstr = ctypes.c_void_p()
                    try:
                        hr_el = _vcall(
                            arr, 4, ctypes.c_long, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p)
                        )(arr, idx, ctypes.byref(rng))
                        if hr_el != 0 or not rng.value:
                            continue
                        hr_txt = _vcall(
                            rng, 12, ctypes.c_long, ctypes.c_int, ctypes.POINTER(ctypes.c_void_p)
                        )(rng, 320, ctypes.byref(bstr))
                        if hr_txt == 0 and bstr.value:
                            pieces.append(ctypes.wstring_at(bstr.value))
                    finally:
                        if bstr.value:
                            self._oleaut32.SysFreeString(bstr)
                        _com_release(rng)
                return clean_probe_text(" ".join(pieces))
            finally:
                _com_release(arr)

        def _read_element_chain_selection(self, start_elem: ctypes.c_void_p) -> str:
            current = start_elem
            owns_current = False
            try:
                pid = ctypes.c_int(0)
                if (
                    _vcall(current, 20, ctypes.c_long, ctypes.POINTER(ctypes.c_int))(
                        current, ctypes.byref(pid)
                    ) == 0
                    and int(pid.value) in self._ignored_pids
                ):
                    return ""

                for _ in range(5):
                    for pattern_id in (_UIA_TEXT_PATTERN_ID, _UIA_TEXT_PATTERN2_ID):
                        pat = ctypes.c_void_p()
                        try:
                            hr = _vcall(
                                current,
                                16,
                                ctypes.c_long,
                                ctypes.c_int,
                                ctypes.POINTER(ctypes.c_void_p),
                            )(current, pattern_id, ctypes.byref(pat))
                            if hr == 0 and pat.value:
                                text = self._extract_selection_from_pattern(pat)
                                if len(text) >= 2:
                                    return text
                        finally:
                            _com_release(pat)

                    if self._walker is None or not self._walker.value:
                        break
                    parent = ctypes.c_void_p()
                    hr_p = _vcall(
                        self._walker,
                        3,
                        ctypes.c_long,
                        ctypes.c_void_p,
                        ctypes.POINTER(ctypes.c_void_p),
                    )(self._walker, current, ctypes.byref(parent))
                    if owns_current:
                        _com_release(current)
                        owns_current = False
                    if hr_p != 0 or not parent.value:
                        break
                    current = parent
                    owns_current = True
                return ""
            finally:
                if owns_current:
                    _com_release(current)

        def read_selected_text(self, x: int, y: int) -> str:
            if not self._ensure_uia() or self._uia is None:
                return ""
            try:
                focused = ctypes.c_void_p()
                try:
                    hr = _vcall(
                        self._uia, 8, ctypes.c_long, ctypes.POINTER(ctypes.c_void_p)
                    )(self._uia, ctypes.byref(focused))
                    if hr == 0 and focused.value:
                        text = self._read_element_chain_selection(focused)
                        if len(text) >= 2:
                            return text
                finally:
                    _com_release(focused)

                pointed = ctypes.c_void_p()
                try:
                    hr_pt = _vcall(
                        self._uia,
                        7,
                        ctypes.c_long,
                        wt.POINT,
                        ctypes.POINTER(ctypes.c_void_p),
                    )(self._uia, wt.POINT(x, y), ctypes.byref(pointed))
                    if hr_pt == 0 and pointed.value:
                        return self._read_element_chain_selection(pointed)
                finally:
                    _com_release(pointed)
            except Exception:
                logger.debug("UIA selection lookup failed", exc_info=True)
            return ""

        def capture_patch(
            self,
            bbox: tuple[int, int, int, int],
            *,
            mode: Literal["cursor", "full"] = "cursor",
            captured_at: float | None = None,
        ) -> CursorPatch | None:
            left, top, right, bottom = bbox
            if right - left < 24 or bottom - top < 16:
                return None
            try:
                from PIL import Image, ImageGrab

                img = ImageGrab.grab(bbox=(left, top, right, bottom), all_screens=True).convert("RGB")
                if img.width < 16 or img.height < 12:
                    return None
                luma_thumb = img.convert("L").resize((16, 8), Image.Resampling.BILINEAR).tobytes()
                buf = io.BytesIO()
                img.save(buf, format="JPEG", quality=88, subsampling=0)
                encoded = base64.b64encode(buf.getvalue()).decode("ascii")
                frame = PerceptionFrame(
                    image_base64=encoded,
                    mime_type="image/jpeg",
                    width=img.width,
                    height=img.height,
                    source="cursor_ocr",
                    captured_at=time.time() if captured_at is None else float(captured_at),
                    ocr_scope=ScreenOcrScope(mode=mode),
                )
                return CursorPatch(frame=frame, luma_thumb=luma_thumb)
            except Exception:
                return None

        def close(self) -> None:
            _com_release(self._walker)
            _com_release(self._uia)
            self._walker = None
            self._uia = None
