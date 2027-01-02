#!/usr/bin/env python3
"""Local presubmit checks for Git hooks."""

from __future__ import annotations

import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import NamedTuple


ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, "") and str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts.presubmit_scope import PresubmitPlan, build_presubmit_plan, full_presubmit_plan


FRONTEND = ROOT / "frontend"
ZERO_SHA = "0" * 40
COMMIT_TYPES = (
    "feat",
    "fix",
    "docs",
    "style",
    "refactor",
    "perf",
    "test",
    "build",
    "ci",
    "chore",
    "revert",
)
CONVENTIONAL_TITLE_RE = re.compile(
    rf"^({'|'.join(COMMIT_TYPES)})(\([A-Za-z0-9._/-]+\))?!?: .+"
)
VERSION_BUMP_RE = re.compile(r"^Bump version to \d+\.\d+\.\d+")
MERGE_RE = re.compile(r"^Merge (branch|pull request|remote-tracking branch) .+")
REVERT_RE = re.compile(r'^Revert ".+"')
MAX_TITLE_LENGTH = 100


class RefUpdate(NamedTuple):
    """Single branch update line delivered to Git's pre-push hook."""

    local_ref: str
    local_sha: str
    remote_ref: str
    remote_sha: str


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: presubmit.py <commit-msg|pre-push> [...]", file=sys.stderr)
        return 2

    command = sys.argv[1]
    if command == "commit-msg":
        if len(sys.argv) != 3:
            print("usage: presubmit.py commit-msg <message-file>", file=sys.stderr)
            return 2
        return validate_commit_message_file(Path(sys.argv[2]))
    if command == "pre-push":
        remote_name = sys.argv[2] if len(sys.argv) >= 3 else ""
        remote_url = sys.argv[3] if len(sys.argv) >= 4 else ""
        return pre_push(remote_name, remote_url, sys.stdin.read())

    print(f"unknown presubmit command: {command}", file=sys.stderr)
    return 2


def pre_push(remote_name: str, remote_url: str, hook_input: str) -> int:
    if os.environ.get("SKIP_PRESUBMIT") == "1":
        print("presubmit: skipped because SKIP_PRESUBMIT=1")
        return run_git_lfs_pre_push(remote_name, remote_url, hook_input)

    updates = parse_branch_updates(hook_input)
    commits = commits_from_pre_push_input(remote_name, hook_input)
    if commits:
        result = validate_commit_titles(commits)
        if result != 0:
            return result
    else:
        print("presubmit: no branch commits to validate")

    if os.environ.get("SHINSEKAI_PRESUBMIT_FULL") == "1":
        print("presubmit: running full suite because SHINSEKAI_PRESUBMIT_FULL=1")
        plan = full_presubmit_plan(has_frontend=(FRONTEND / "package.json").exists())
    elif not updates:
        print("presubmit: no branch updates to test; skipping tests")
        return run_git_lfs_pre_push(remote_name, remote_url, hook_input)
    elif not commits:
        print("presubmit: no unpushed branch commits to test; skipping tests")
        return run_git_lfs_pre_push(remote_name, remote_url, hook_input)
    else:
        changed_files = changed_files_from_commits(commits, remote_name=remote_name)
        if not changed_files:
            print("presubmit: no modified files detected; skipping tests")
            return run_git_lfs_pre_push(remote_name, remote_url, hook_input)
        plan = build_presubmit_plan(changed_files, root=ROOT)
        print_plan_summary(changed_files, plan)

    checks = build_checks(plan)
    if checks is None:
        return 1
    if not checks:
        print("presubmit: no affected test modules for modified files; skipping tests")
        return run_git_lfs_pre_push(remote_name, remote_url, hook_input)

    for label, command, cwd in checks:
        result = run_check(label, command, cwd)
        if result != 0:
            return result

    return run_git_lfs_pre_push(remote_name, remote_url, hook_input)


def parse_branch_updates(hook_input: str) -> list[RefUpdate]:
    """Parse non-delete branch updates from pre-push stdin."""
    updates: list[RefUpdate] = []
    for raw_line in hook_input.splitlines():
        parts = raw_line.split()
        if len(parts) < 4:
            continue
        local_ref, local_sha, remote_ref, remote_sha = parts[:4]
        if local_sha == ZERO_SHA or not local_ref.startswith("refs/heads/"):
            continue
        updates.append(RefUpdate(local_ref, local_sha, remote_ref, remote_sha))
    return updates


def commits_from_pre_push_input(remote_name: str, hook_input: str) -> list[str]:
    del remote_name  # Retained in public signature for callers/tests.
    commits: list[str] = []
    seen: set[str] = set()

    for update in parse_branch_updates(hook_input):
        if update.remote_sha == ZERO_SHA:
            rev_args = ["rev-list", update.local_sha, "--not", "--remotes"]
        else:
            rev_args = ["rev-list", f"{update.remote_sha}..{update.local_sha}", "--not", "--remotes"]

        result = git(rev_args, capture_output=True)
        if result.returncode != 0:
            print(result.stderr, file=sys.stderr, end="")
            raise SystemExit(result.returncode)

        for sha in result.stdout.splitlines():
            if sha and sha not in seen:
                seen.add(sha)
                commits.append(sha)

    return commits


def changed_files_from_commits(commits: list[str], remote_name: str = "") -> list[str]:
    """Collect modified repository paths across ordinary and merge commits."""
    files: list[str] = []
    seen: set[str] = set()
    resolved_default_main = False
    default_main_ref: str | None = None

    for sha in commits:
        parents = commit_parents(sha)
        if len(parents) < 2:
            result = git(
                [
                    "-c",
                    "core.quotepath=false",
                    "diff-tree",
                    "--no-commit-id",
                    "--name-only",
                    "-r",
                    "--root",
                    "--no-renames",
                    sha,
                ],
                capture_output=True,
            )
            if result.returncode != 0:
                print(result.stderr, file=sys.stderr, end="")
                raise SystemExit(result.returncode)
            _collect_paths(result.stdout, files, seen)
            continue

        if not resolved_default_main:
            default_main_ref = resolve_default_main_ref(remote_name)
            resolved_default_main = True
        base = parents[1] if default_main_ref and is_ancestor(parents[1], default_main_ref) else parents[0]
        diff_result = git(
            ["-c", "core.quotepath=false", "diff", "--name-only", "--no-renames", f"{base}..{sha}"],
            capture_output=True,
        )
        if diff_result.returncode != 0:
            print(diff_result.stderr, file=sys.stderr, end="")
            raise SystemExit(diff_result.returncode)
        _collect_paths(diff_result.stdout, files, seen)

    return files


def resolve_default_main_ref(remote_name: str) -> str | None:
    candidates: list[str] = []
    if remote_name:
        candidates.append(f"{remote_name}/main")
    if "origin/main" not in candidates:
        candidates.append("origin/main")
    for ref in candidates:
        result = git(["rev-parse", "--verify", "--quiet", ref], capture_output=True)
        if result.returncode == 0:
            return ref
    return None


def commit_parents(sha: str) -> list[str]:
    result = git(["rev-list", "--parents", "-n", "1", sha], capture_output=True)
    if result.returncode != 0:
        print(result.stderr, file=sys.stderr, end="")
        raise SystemExit(result.returncode)
    tokens = result.stdout.strip().split()
    return tokens[1:] if len(tokens) > 1 else []


def is_ancestor(ancestor: str, descendant: str) -> bool:
    result = git(["merge-base", "--is-ancestor", ancestor, descendant], capture_output=True)
    return result.returncode == 0


def _collect_paths(stdout: str, files: list[str], seen: set[str]) -> None:
    for line in stdout.splitlines():
        normalized = line.strip().replace("\\", "/")
        if normalized and normalized not in seen:
            seen.add(normalized)
            files.append(normalized)


def build_checks(
    plan: PresubmitPlan,
    *,
    root: Path = ROOT,
    frontend: Path = FRONTEND,
) -> list[tuple[str, list[str], Path]] | None:
    """Convert a PresubmitPlan into concrete check commands; return None if pnpm is missing."""
    checks: list[tuple[str, list[str], Path]] = []
    if plan.has_python_checks:
        pytest_cmd = python_test_command() + [
            "-m",
            "pytest",
            "-v",
            "--tb=short",
            "--strict-markers",
            "-p",
            "no:warnings",
            "-o",
            f"cache_dir={pytest_cache_dir()}",
        ]
        if not plan.python_full:
            pytest_cmd.extend(plan.python_targets)
        label = "Python tests (full)" if plan.python_full else "Python tests (scoped)"
        checks.append((label, pytest_cmd, root))

    if plan.has_frontend_checks and (frontend / "package.json").exists():
        pnpm = shutil.which("pnpm")
        if pnpm is None:
            print("presubmit: pnpm is required for frontend checks but was not found.", file=sys.stderr)
            return None

        if plan.frontend_format_full:
            checks.append(("Frontend format (full)", [pnpm, "format:check"], frontend))
        elif plan.frontend_format_files:
            checks.append(
                (
                    "Frontend format (scoped)",
                    [pnpm, "exec", "prettier", "--check", "--ignore-unknown", *plan.frontend_format_files],
                    frontend,
                )
            )

        if plan.frontend_typecheck:
            checks.append(("Frontend type check", [pnpm, "lint:types"], frontend))

        if plan.frontend_test_full:
            checks.append(("Frontend unit tests (full)", [pnpm, "test"], frontend))
        elif plan.frontend_test_targets:
            checks.append(
                (
                    "Frontend unit tests (scoped)",
                    [pnpm, "exec", "vitest", "run", *plan.frontend_test_targets],
                    frontend,
                )
            )

    return checks


def print_plan_summary(changed_files: list[str], plan: PresubmitPlan) -> None:
    print(f"presubmit: detected {len(changed_files)} modified file(s)")
    if plan.python_full:
        print("presubmit: Python tests -> full suite")
    elif plan.python_targets:
        print(f"presubmit: Python tests -> {', '.join(plan.python_targets)}")
    else:
        print("presubmit: Python tests -> skipped")

    frontend_parts: list[str] = []
    if plan.frontend_format_full:
        frontend_parts.append("format (full)")
    elif plan.frontend_format_files:
        frontend_parts.append(f"format ({len(plan.frontend_format_files)} file(s))")
    if plan.frontend_typecheck:
        frontend_parts.append("typecheck")
    if plan.frontend_test_full:
        frontend_parts.append("vitest (full)")
    elif plan.frontend_test_targets:
        frontend_parts.append(f"vitest ({', '.join(plan.frontend_test_targets)})")

    if frontend_parts:
        print(f"presubmit: Frontend checks -> {', '.join(frontend_parts)}")
    else:
        print("presubmit: Frontend checks -> skipped")


def validate_commit_message_file(message_file: Path) -> int:
    try:
        lines = message_file.read_text(encoding="utf-8").splitlines()
    except UnicodeDecodeError:
        lines = message_file.read_text().splitlines()

    title = next((line.strip() for line in lines if line.strip() and not line.startswith("#")), "")
    return validate_title(title)


def validate_commit_titles(commits: list[str]) -> int:
    invalid: list[tuple[str, str]] = []

    for sha in commits:
        result = git(["log", "-1", "--format=%s", sha], capture_output=True)
        if result.returncode != 0:
            print(result.stderr, file=sys.stderr, end="")
            return result.returncode
        title = result.stdout.strip()
        if not is_valid_title(title):
            invalid.append((sha[:12], title))

    if invalid:
        print("presubmit: commit title check failed.", file=sys.stderr)
        for sha, title in invalid:
            print(f"  {sha} {title}", file=sys.stderr)
        print_commit_title_help()
        return 1

    print(f"presubmit: validated {len(commits)} commit title(s)")
    return 0


def validate_title(title: str) -> int:
    if is_valid_title(title):
        return 0

    print(f"presubmit: invalid commit title: {title}", file=sys.stderr)
    print_commit_title_help()
    return 1


def is_valid_title(title: str) -> bool:
    if not title or len(title) > MAX_TITLE_LENGTH:
        return False
    if title.lower().startswith(("wip", "fixup!", "squash!")):
        return False
    return bool(
        CONVENTIONAL_TITLE_RE.match(title)
        or MERGE_RE.match(title)
        or REVERT_RE.match(title)
        or VERSION_BUMP_RE.match(title)
    )


def print_commit_title_help() -> None:
    print(
        "\nCommit title format:\n"
        "  <type>(optional-scope)!: summary\n\n"
        f"Allowed types: {', '.join(COMMIT_TYPES)}\n"
        "Examples:\n"
        "  feat(plugin): add registry cache\n"
        "  fix: handle missing runtime manifest\n"
        "  chore!: drop legacy config key\n"
        f"Keep the title at or below {MAX_TITLE_LENGTH} characters.\n",
        file=sys.stderr,
    )


def run_check(label: str, command: list[str], cwd: Path) -> int:
    print(f"\n==> {label}")
    print(f"    {' '.join(command)}")
    env = os.environ.copy()
    env.setdefault("QT_QPA_PLATFORM", "offscreen")
    env.setdefault("PYTHONIOENCODING", "utf-8")
    result = subprocess.run(command, cwd=cwd, env=env)
    if result.returncode != 0:
        print(f"presubmit: {label} failed.", file=sys.stderr)
    return result.returncode


def python_test_command() -> list[str]:
    override = os.environ.get("SHINSEKAI_PRESUBMIT_PYTHON")
    if override:
        return shlex.split(override, posix=os.name != "nt")
    return [sys.executable]


def pytest_cache_dir() -> str:
    return str(Path(tempfile.gettempdir()) / "shinsekai-pytest-cache")


def run_git_lfs_pre_push(remote_name: str, remote_url: str, hook_input: str) -> int:
    if shutil.which("git-lfs") is None:
        if repository_uses_lfs():
            print("presubmit: git-lfs is required for this repository but was not found.", file=sys.stderr)
            return 1
        return 0

    result = subprocess.run(
        ["git", "lfs", "pre-push", remote_name, remote_url],
        cwd=ROOT,
        input=hook_input,
        text=True,
    )
    return result.returncode


def repository_uses_lfs() -> bool:
    attributes = ROOT / ".gitattributes"
    if not attributes.exists():
        return False
    try:
        return "filter=lfs" in attributes.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return "filter=lfs" in attributes.read_text(errors="ignore")


def git(args: list[str], capture_output: bool = False) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", *args],
        cwd=ROOT,
        text=True,
        capture_output=capture_output,
    )


if __name__ == "__main__":
    raise SystemExit(main())
