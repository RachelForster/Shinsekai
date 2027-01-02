"""Structural and legacy-removal guards for ``application.characters.management``."""

from __future__ import annotations

import ast
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[4]
CHAR_DIR = REPO_ROOT / "application" / "characters"
MODULES = (
    "management.py",
    "persistence.py",
    "validation.py",
    "profile_mutations.py",
    "sprite_assets.py",
    "package_transfer.py",
)


def test_character_management_modules_stay_compact() -> None:
    for name in MODULES:
        line_count = len((CHAR_DIR / name).read_text(encoding="utf-8").splitlines())
        assert line_count <= 260, f"{name} unexpectedly grew to {line_count} lines"


def test_character_management_has_no_legacy_character_manager_or_dict_probing() -> None:
    for name in (*MODULES, "model_assets.py"):
        source = (CHAR_DIR / name).read_text(encoding="utf-8")
        tree = ast.parse(source, filename=name)
        for node in ast.walk(tree):
            if isinstance(node, ast.Name):
                assert node.id != "CharacterManager", f"Legacy CharacterManager reference in {name}"
            elif isinstance(node, ast.Attribute):
                assert node.attr != "character_manager", f"Legacy character_manager access in {name}"
            elif isinstance(node, ast.Constant) and isinstance(node.value, str):
                assert node.value != "add_character", f"Legacy add_character probe in {name}"
