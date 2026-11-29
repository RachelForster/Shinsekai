"""
Plugin discovery (class / import paths) vs runtime capability registration (LLM, TTS, handlers, …).
"""

from __future__ import annotations

from sdk.register.discovery import PluginDiscoveryRegistry
from sdk.register.registry import PluginCapabilityRegistry, PluginRegister

__all__ = [
    "PluginCapabilityRegistry",
    "PluginDiscoveryRegistry",
    "PluginRegister",
]
