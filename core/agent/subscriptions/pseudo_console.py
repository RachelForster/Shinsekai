"""A Windows console without a window (ConPTY), for programs that only answer in a terminal."""

from __future__ import annotations

import ctypes
import subprocess
from ctypes import wintypes
from pathlib import Path

_EXTENDED_STARTUP, _UNICODE_ENVIRONMENT, _USE_HANDLES = 0x80000, 0x400, 0x100
_PSEUDO_CONSOLE_ATTRIBUTE = 0x20016


class _Size(ctypes.Structure):
    _fields_ = [("columns", ctypes.c_short), ("rows", ctypes.c_short)]


class _Startup(ctypes.Structure):
    _fields_ = [
        ("cb", wintypes.DWORD),
        ("texts", wintypes.LPWSTR * 3),
        ("numbers", wintypes.DWORD * 7),
        ("flags", wintypes.DWORD),
        ("shorts", wintypes.WORD * 2),
        ("reserved", ctypes.c_void_p),
        ("handles", wintypes.HANDLE * 3),
        ("attributes", ctypes.c_void_p),
    ]


class _Process(ctypes.Structure):
    _fields_ = [
        ("process", wintypes.HANDLE),
        ("thread", wintypes.HANDLE),
        ("pid", wintypes.DWORD),
        ("thread_id", wintypes.DWORD),
    ]


def _kernel() -> ctypes.WinDLL:
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    pointer, size, dword = ctypes.c_void_p, ctypes.c_size_t, wintypes.DWORD
    kernel.CreatePseudoConsole.argtypes = [_Size, wintypes.HANDLE, wintypes.HANDLE, dword, pointer]
    kernel.ClosePseudoConsole.argtypes = [pointer]
    kernel.InitializeProcThreadAttributeList.argtypes = [pointer, dword, dword, pointer]
    kernel.UpdateProcThreadAttribute.argtypes = [pointer, dword, size, pointer, size, pointer, pointer]
    kernel.DeleteProcThreadAttributeList.argtypes = [pointer]
    kernel.CreateProcessW.argtypes = [
        *(wintypes.LPCWSTR, wintypes.LPWSTR, pointer, pointer, wintypes.BOOL),
        *(dword, pointer, wintypes.LPCWSTR, pointer, pointer),
    ]
    return kernel


class PseudoConsole:
    """One program in its own hidden console; raises ``OSError`` when it cannot start."""

    def __init__(self, command: list[str], folder: Path, environment: dict[str, str], columns: int, rows: int) -> None:
        self._kernel = _kernel()
        self._console = ctypes.c_void_p()
        self._output, self._input = wintypes.HANDLE(), wintypes.HANDLE()
        program_input, program_output = wintypes.HANDLE(), wintypes.HANDLE()
        self._check(self._kernel.CreatePipe(ctypes.byref(program_input), ctypes.byref(self._input), None, 0))
        self._check(self._kernel.CreatePipe(ctypes.byref(self._output), ctypes.byref(program_output), None, 0))
        made = self._kernel.CreatePseudoConsole(
            _Size(columns, rows), program_input, program_output, 0, ctypes.byref(self._console)
        )
        # The console has its own copies. Reading ends once the last writer is gone.
        self._kernel.CloseHandle(program_input)
        self._kernel.CloseHandle(program_output)
        if made != 0:
            self._console = ctypes.c_void_p()
            self.close()
            raise OSError("no pseudo console")
        try:
            self.pid = self._start(command, folder, environment)
        except OSError:
            self.close()
            raise

    @staticmethod
    def _check(done: int) -> None:
        if not done:
            raise ctypes.WinError(ctypes.get_last_error())

    def _start(self, command: list[str], folder: Path, environment: dict[str, str]) -> int:
        kernel, needed = self._kernel, ctypes.c_size_t()
        kernel.InitializeProcThreadAttributeList(None, 1, 0, ctypes.byref(needed))
        attributes = ctypes.create_string_buffer(needed.value)
        self._check(kernel.InitializeProcThreadAttributeList(attributes, 1, 0, ctypes.byref(needed)))
        try:
            pointer_size = ctypes.sizeof(ctypes.c_void_p)
            self._check(
                kernel.UpdateProcThreadAttribute(
                    attributes, 0, _PSEUDO_CONSOLE_ATTRIBUTE, self._console, pointer_size, None, None
                )
            )
            # Empty standard handles, so the program uses the console and not this process's own.
            startup = _Startup(cb=ctypes.sizeof(_Startup), flags=_USE_HANDLES)
            startup.attributes = ctypes.addressof(attributes)
            started = _Process()
            line = ctypes.create_unicode_buffer(subprocess.list2cmdline(command))
            block = ctypes.create_unicode_buffer("".join(f"{name}={value}\0" for name, value in environment.items()))
            flags = _EXTENDED_STARTUP | _UNICODE_ENVIRONMENT
            self._check(
                kernel.CreateProcessW(
                    *(None, line, None, None, False, flags),
                    *(ctypes.addressof(block), str(folder), ctypes.byref(startup), ctypes.byref(started)),
                )
            )
        finally:
            kernel.DeleteProcThreadAttributeList(attributes)
        kernel.CloseHandle(started.process)
        kernel.CloseHandle(started.thread)
        return started.pid

    def read(self) -> bytes:
        """Waits for output; empty after the console was closed."""
        buffer, count = ctypes.create_string_buffer(65536), wintypes.DWORD()
        done = self._kernel.ReadFile(self._output, buffer, len(buffer), ctypes.byref(count), None)
        return buffer.raw[: count.value] if done else b""

    def write(self, data: bytes) -> None:
        self._kernel.WriteFile(self._input, data, len(data), ctypes.byref(wintypes.DWORD()), None)

    def hang_up(self) -> None:
        """Close the console, which ends ``read``; call it while another thread still reads."""
        console, self._console = self._console, ctypes.c_void_p()
        if console:
            self._kernel.ClosePseudoConsole(console)

    def close(self) -> None:
        self.hang_up()
        for name in ("_input", "_output"):
            handle = getattr(self, name)
            setattr(self, name, wintypes.HANDLE())
            if handle:
                self._kernel.CloseHandle(handle)


__all__ = ["PseudoConsole"]
