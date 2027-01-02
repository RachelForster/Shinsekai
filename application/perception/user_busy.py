"""Signs on this computer that the user is occupied: a call, a full-screen program, do-not-disturb.

Only what the system states outright counts. An idle mouse or a locked screen says nothing: the
user may be chatting from the phone.
"""

from __future__ import annotations

import sys
from typing import Protocol

BUSY_MICROPHONE = "microphone"
"""Another program is recording from the microphone (a call or an online meeting)."""
BUSY_CAMERA = "camera"
BUSY_FULL_SCREEN = "full_screen"
"""A full-screen program, game or presentation is in front."""
BUSY_DO_NOT_DISTURB = "do_not_disturb"
"""The system's own do-not-disturb is on."""


class UserBusyProbe(Protocol):
    """Read-only check of the computer the host runs on."""

    def busy_reason(self) -> str:
        """Why the user looks occupied (a ``BUSY_*`` value), or ``""``."""
        ...


class NullUserBusyProbe:
    """For platforms without such signals: the user never looks occupied."""

    def busy_reason(self) -> str:
        return ""


def create_user_busy_probe() -> UserBusyProbe:
    if sys.platform != "win32":
        return NullUserBusyProbe()
    from application.perception.windows_user_busy import WindowsUserBusyProbe

    return WindowsUserBusyProbe()


__all__ = [
    "BUSY_CAMERA",
    "BUSY_DO_NOT_DISTURB",
    "BUSY_FULL_SCREEN",
    "BUSY_MICROPHONE",
    "NullUserBusyProbe",
    "UserBusyProbe",
    "create_user_busy_probe",
]
