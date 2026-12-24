"""Regression tests for ``sdk.cli.scaffold`` generated plugins."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest

from sdk.cli.scaffold import validate_package_name, write_plugin_project
from sdk.plugin import PluginBase
from sdk.plugin_host_context import PluginHostContext
from sdk.register import PluginCapabilityRegistry


def _load_plugin_class(plugin_file: Path, class_name: str) -> type[PluginBase]:
    spec = importlib.util.spec_from_file_location("test_scaffolded_plugin", plugin_file)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    cls = getattr(module, class_name)
    assert issubclass(cls, PluginBase)
    return cls


def test_scaffolded_plugin_with_settings_initializes_against_real_registry(tmp_path: Path) -> None:
    dest = write_plugin_project(
        root=tmp_path,
        package="demo_widget",
        plugin_id="com.example.demo_widget",
        display_name="Demo Widget",
        include_settings_ui=True,
    )

    plugin_cls = _load_plugin_class(dest / "plugin.py", "DemoWidgetPlugin")
    plugin = plugin_cls()
    registry = PluginCapabilityRegistry()
    registry.set_settings_ui_plugin_context(plugin.plugin_id, plugin.plugin_version)
    try:
        plugin.initialize(registry, dest, PluginHostContext.from_config_manager(None))
    finally:
        registry.clear_settings_ui_plugin_context()

    contributions = registry.frontend_config_contributions
    assert len(contributions) == 1
    page = contributions[0]
    assert page.page_id == "demo_widget.settings"
    assert page.plugin_id == "com.example.demo_widget"
    assert page.load_values() == {"enabled": True}
    page.save_values({"enabled": False})
    assert page.load_values() == {"enabled": False}
    assert plugin.shutdown() is None


def test_scaffolded_minimal_plugin_initializes_cleanly(tmp_path: Path) -> None:
    dest = write_plugin_project(
        root=tmp_path,
        package="minimal_hook",
        plugin_id="com.example.minimal_hook",
        display_name="Minimal Hook",
        include_settings_ui=False,
    )

    plugin_cls = _load_plugin_class(dest / "plugin.py", "MinimalHookPlugin")
    plugin = plugin_cls()
    registry = PluginCapabilityRegistry()
    plugin.initialize(registry, dest, PluginHostContext.from_config_manager(None))

    assert registry.frontend_config_contributions == []
    assert plugin.shutdown() is None


@pytest.mark.parametrize("bad_name", ["", "Demo", "1demo", "demo-widget", "demo.widget"])
def test_validate_package_name_rejects_invalid_names(bad_name: str) -> None:
    with pytest.raises(ValueError, match="snake_case"):
        validate_package_name(bad_name)
