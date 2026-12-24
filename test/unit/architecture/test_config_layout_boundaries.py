"""Architecture guardrails enforcing the finalized ``config/`` package layout."""

from __future__ import annotations

import ast
from pathlib import Path

from test.unit.architecture.test_import_boundaries import SOURCE_DIRECTORIES

REPO_ROOT = Path(__file__).resolve().parents[3]
CONFIG_ROOT = REPO_ROOT / "config"

RETIRED_CONFIG_MODULE_NAMES = frozenset(
    {
        "adapter_extra_kwargs",
        "background_manager",
        "character_assets",
        "character_config",
        "character_manager",
        "feature_flags",
        "llm_defaults",
        "mirror_env",
        "network_proxy",
        "perception",
        "schema",
        "sprite_files",
        "sprite_groups",
        "sprite_mouth",
        "sprite_voice",
        "t2i_defaults",
        "tts_cloud_defaults",
        "tts_provider_config",
        "vision_defaults",
    }
)
RETIRED_CONFIG_MODULES = frozenset(f"config.{name}" for name in RETIRED_CONFIG_MODULE_NAMES)
RETIRED_CONFIG_ROOT_FILES = RETIRED_CONFIG_MODULE_NAMES | {"background_ops"}


def _imported_config_targets(source: Path) -> set[str]:
    tree = ast.parse(source.read_text(encoding="utf-8"), filename=str(source))
    targets: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                targets.add(alias.name)
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            targets.add(node.module)
            if node.module == "config":
                for alias in node.names:
                    targets.add(f"config.{alias.name}")
    return targets


def test_retired_config_root_files_are_removed_and_packages_exist() -> None:
    for stem in sorted(RETIRED_CONFIG_ROOT_FILES):
        assert not (CONFIG_ROOT / f"{stem}.py").exists(), f"Retired file still exists: config/{stem}.py"

    for package in ("models", "specs", "providers", "env", "sprites", "character_ops", "background_ops"):
        assert (CONFIG_ROOT / package / "__init__.py").is_file(), f"Missing package: config/{package}/"


def test_active_source_does_not_import_retired_config_modules() -> None:
    sources: list[Path] = [REPO_ROOT / "main.py"]
    for directory in SOURCE_DIRECTORIES:
        root = REPO_ROOT / directory
        if root.is_dir():
            sources.extend(sorted(root.rglob("*.py")))

    offenders: list[tuple[str, str]] = []
    for source in sources:
        if not source.is_file():
            continue
        relative = source.relative_to(REPO_ROOT).as_posix()
        for target in sorted(_imported_config_targets(source)):
            prefix_match = next(
                (mod for mod in RETIRED_CONFIG_MODULES if target == mod or target.startswith(f"{mod}.")),
                None,
            )
            if prefix_match is not None:
                offenders.append((relative, target))

    assert not offenders, f"Active source must use new config subpackage paths: {offenders}"


def test_config_source_files_stay_within_500_lines() -> None:
    oversized = [
        (source.relative_to(REPO_ROOT).as_posix(), len(source.read_text(encoding="utf-8").splitlines()))
        for source in sorted(CONFIG_ROOT.rglob("*.py"))
        if "__pycache__" not in source.parts
        and len(source.read_text(encoding="utf-8").splitlines()) > 500
    ]
    assert not oversized, f"config/ Python files must stay <= 500 lines: {oversized}"
