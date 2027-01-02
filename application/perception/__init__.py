"""Application orchestration and chat hooks for real-time game perception."""

from application.perception.coordinator import PerceptionCoordinator
from application.perception.cursor_reader import create_default_cursor_probe
from application.perception.hooks import PerceptionAutoHooks, install_perception_hooks
from application.perception.scene_profiles import (
    list_available_scene_profiles,
    normalize_scene_pin_input,
)
from application.perception.server_launcher import (
    PerceptionLocalServerManager,
    discover_perception_python,
    get_perception_server_manager,
    shutdown_perception_local_server,
)
from application.perception.privacy.window_inventory import create_default_window_inventory

__all__ = [
    "PerceptionAutoHooks",
    "PerceptionCoordinator",
    "PerceptionLocalServerManager",
    "create_default_cursor_probe",
    "create_default_window_inventory",
    "discover_perception_python",
    "get_perception_server_manager",
    "install_perception_hooks",
    "list_available_scene_profiles",
    "normalize_scene_pin_input",
    "shutdown_perception_local_server",
]
