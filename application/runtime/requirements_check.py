"""Runtime Python distribution requirement parsing and verification (stdlib-only top level)."""

from __future__ import annotations

import platform
import re
import sys
from pathlib import Path

from core.runtime_env.requirements import (
    RequirementCheck,
    check_requirement,
    requirement_name,
)


UNSATISFIED_REQUIREMENTS_PREFIX = "unsatisfied Python runtime requirements:"
_LEGACY_DISTRIBUTION_PREFIXES = (
    "missing Python runtime distributions:",
    "unsatisfied Python runtime distributions:",
)


class RuntimeDistributionError(RuntimeError):
    """Raised when required Python distributions are missing or incompatible."""

    def __init__(self, checks: list[RequirementCheck]) -> None:
        self.distributions = list(dict.fromkeys(check.name for check in checks))
        detail = "; ".join(check.issue for check in checks)
        super().__init__(f"{UNSATISFIED_REQUIREMENTS_PREFIX} {detail}")


def default_runtime_requirements_file(repo_root: Path, profile: str) -> str:
    if profile == "desktop-core":
        core = repo_root / "requirements-runtime-core.txt"
        if core.is_file():
            return str(core)
    return str(repo_root / "requirements.txt")


def check_runtime_requirements(
    repo_root: Path,
    requirements_file: str | None,
    profile: str,
) -> None:
    requirements_file = requirements_file or default_runtime_requirements_file(
        repo_root, profile
    )
    if not requirements_file:
        return
    requirements_path = Path(requirements_file).expanduser()
    if not requirements_path.is_absolute():
        requirements_path = repo_root / requirements_path
    check_required_distributions(requirements_path)


def check_required_distributions(requirements_path: Path) -> None:
    if not requirements_path.is_file():
        raise FileNotFoundError(f"requirements file not found: {requirements_path}")

    unsatisfied = [
        check
        for requirement in iter_requirements(requirements_path)
        if not (check := check_requirement(requirement)).satisfied
    ]
    if unsatisfied:
        raise RuntimeDistributionError(unsatisfied)


def missing_distributions_from_message(message: str) -> list[str]:
    if UNSATISFIED_REQUIREMENTS_PREFIX in message:
        tail = message.split(UNSATISFIED_REQUIREMENTS_PREFIX, 1)[1].splitlines()[0]
        names: list[str] = []
        for entry in tail.split(";", maxsplit=128):
            cleaned = entry.strip()
            if not cleaned:
                continue
            token = cleaned.split(maxsplit=1)[0]
            name = requirement_name(token) or token
            if name and name not in names:
                names.append(name)
        return names
    for prefix in _LEGACY_DISTRIBUTION_PREFIXES:
        if prefix in message:
            tail = message.split(prefix, 1)[1].splitlines()[0]
            names = []
            for item in tail.split(",", maxsplit=128):
                cleaned = item.strip()
                if cleaned and cleaned not in names:
                    names.append(cleaned)
            return names
    return []


def iter_requirements(requirements_path: Path, seen: set[Path] | None = None):
    requirements_path = requirements_path.resolve()
    seen = seen or set()
    if requirements_path in seen:
        return
    seen.add(requirements_path)
    for raw_line in requirements_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.split("#", 1)[0].strip()
        if not line:
            continue

        included_path = _included_requirements_path(requirements_path, line)
        if included_path is not None:
            yield from iter_requirements(included_path, seen)
            continue

        if line.startswith(("-", "http://", "https://")):
            continue

        requirement, marker = _split_requirement_marker(line)
        if marker and not _marker_applies(marker):
            continue
        if requirement:
            yield requirement


def iter_requirement_names(requirements_path: Path, seen: set[Path] | None = None):
    for requirement in iter_requirements(requirements_path, seen):
        name = requirement_name(requirement)
        if name:
            yield name


def _included_requirements_path(requirements_path: Path, line: str) -> Path | None:
    tokens = line.split()
    if not tokens:
        return None
    if tokens[0] in {"-r", "--requirement"} and len(tokens) >= 2:
        included = Path(tokens[1]).expanduser()
    elif tokens[0].startswith("--requirement="):
        included = Path(tokens[0].split("=", 1)[1]).expanduser()
    else:
        return None
    if not included.is_absolute():
        included = requirements_path.parent / included
    return included


def _split_requirement_marker(line: str) -> tuple[str, str]:
    requirement, separator, marker = line.partition(";")
    if not separator:
        return requirement.strip(), ""
    return requirement.strip(), marker.strip()


def _marker_applies(marker: str) -> bool:
    groups = re.split(r"\s+or\s+", marker)
    return any(_marker_and_group_applies(group) for group in groups)


def _marker_and_group_applies(group: str) -> bool:
    clauses = re.split(r"\s+and\s+", group)
    return all(_marker_clause_applies(clause) for clause in clauses)


def _marker_clause_applies(clause: str) -> bool:
    match = re.fullmatch(
        r'\s*(sys_platform|platform_machine)\s*(==|!=)\s*["\']([^"\']+)["\']\s*',
        clause,
    )
    if not match:
        return True
    name, operator, expected = match.groups()
    actual = sys.platform if name == "sys_platform" else platform.machine()
    if operator == "==":
        return actual == expected
    return actual != expected
