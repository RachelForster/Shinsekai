import subprocess
import sys
from pathlib import Path

import pytest

from scripts import presubmit
from scripts.presubmit_scope import build_presubmit_plan


def test_pre_push_commit_range_excludes_commits_reachable_from_any_remote(monkeypatch):
    calls: list[list[str]] = []

    def fake_git(args, capture_output=False):
        calls.append(args)
        return subprocess.CompletedProcess(args, 0, stdout="local-commit\n", stderr="")

    monkeypatch.setattr(presubmit, "git", fake_git)

    commits = presubmit.commits_from_pre_push_input(
        "origin",
        "refs/heads/topic local-sha refs/heads/topic remote-sha\n",
    )

    assert commits == ["local-commit"]
    assert calls == [["rev-list", "remote-sha..local-sha", "--not", "--remotes"]]


def test_pre_push_new_branch_excludes_commits_reachable_from_any_remote(monkeypatch):
    calls: list[list[str]] = []

    def fake_git(args, capture_output=False):
        calls.append(args)
        return subprocess.CompletedProcess(args, 0, stdout="local-commit\n", stderr="")

    monkeypatch.setattr(presubmit, "git", fake_git)

    commits = presubmit.commits_from_pre_push_input(
        "origin",
        f"refs/heads/topic local-sha refs/heads/topic {presubmit.ZERO_SHA}\n",
    )

    assert commits == ["local-commit"]
    assert calls == [["rev-list", "local-sha", "--not", "--remotes"]]


def test_changed_files_from_commits_dedupes_and_handles_merge_conflicts(monkeypatch):
    calls: list[list[str]] = []

    def fake_git(args, capture_output=False):
        calls.append(args)
        if args[:4] == ["rev-list", "--parents", "-n", "1"]:
            sha = args[-1]
            return subprocess.CompletedProcess(args, 0, stdout=f"{sha} p_{sha}\n", stderr="")
        if args[:3] == ["-c", "core.quotepath=false", "diff-tree"]:
            sha = args[-1]
            if sha == "c1":
                return subprocess.CompletedProcess(args, 0, stdout="scripts\\presubmit.py\nAGENTS.md\n", stderr="")
            if sha == "c2":
                return subprocess.CompletedProcess(
                    args, 0, stdout="scripts/presubmit.py\ntest/unit/scripts/test_presubmit.py\n", stderr=""
                )
        raise AssertionError(f"unexpected git call: {args}")

    monkeypatch.setattr(presubmit, "git", fake_git)

    files = presubmit.changed_files_from_commits(["c1", "c2"])

    assert files == ["scripts/presubmit.py", "AGENTS.md", "test/unit/scripts/test_presubmit.py"]
    assert any(call[:3] == ["-c", "core.quotepath=false", "diff-tree"] for call in calls)


def test_changed_files_from_mixed_push_includes_clean_merge_files(monkeypatch):
    def fake_git(args, capture_output=False):
        if args[:4] == ["rev-list", "--parents", "-n", "1"]:
            sha = args[-1]
            if sha == "ordinary_sha":
                return subprocess.CompletedProcess(args, 0, stdout="ordinary_sha base0\n", stderr="")
            if sha == "merge_sha":
                return subprocess.CompletedProcess(args, 0, stdout="merge_sha ordinary_sha feat_tip\n", stderr="")
        if args[:3] == ["-c", "core.quotepath=false", "diff-tree"] and args[-1] == "ordinary_sha":
            return subprocess.CompletedProcess(args, 0, stdout="docs/README.md\n", stderr="")
        if args[:3] == ["rev-parse", "--verify", "--quiet"]:
            return subprocess.CompletedProcess(args, 0, stdout="origin/main\n", stderr="")
        if args[:2] == ["merge-base", "--is-ancestor"]:
            return subprocess.CompletedProcess(args, 1, stdout="", stderr="")
        if args[:3] == ["-c", "core.quotepath=false", "diff"] and args[-1] == "ordinary_sha..merge_sha":
            return subprocess.CompletedProcess(args, 0, stdout="scripts/presubmit_scope.py\ndocs/README.md\n", stderr="")
        raise AssertionError(f"unexpected git call: {args}")

    monkeypatch.setattr(presubmit, "git", fake_git)

    files = presubmit.changed_files_from_commits(["ordinary_sha", "merge_sha"], remote_name="origin")

    assert files == ["docs/README.md", "scripts/presubmit_scope.py"]


@pytest.mark.parametrize(
    ("second_parent_on_main", "expected_base"),
    [
        (True, "main_parent"),
        (False, "base_parent"),
    ],
)
def test_changed_files_from_clean_merge_picks_expected_diff_base(monkeypatch, second_parent_on_main, expected_base):
    diff_calls: list[list[str]] = []

    def fake_git(args, capture_output=False):
        if args[:3] == ["-c", "core.quotepath=false", "diff-tree"]:
            return subprocess.CompletedProcess(args, 0, stdout="", stderr="")
        if args[:3] == ["rev-parse", "--verify", "--quiet"]:
            return subprocess.CompletedProcess(args, 0, stdout="origin/main\n", stderr="")
        if args[:4] == ["rev-list", "--parents", "-n", "1"]:
            return subprocess.CompletedProcess(args, 0, stdout="merge_sha base_parent main_parent\n", stderr="")
        if args[:2] == ["merge-base", "--is-ancestor"]:
            return subprocess.CompletedProcess(args, 0 if second_parent_on_main else 1, stdout="", stderr="")
        if args[:3] == ["-c", "core.quotepath=false", "diff"]:
            diff_calls.append(args)
            return subprocess.CompletedProcess(args, 0, stdout="frontend/src/features/reminders/ReminderPanel.tsx\n", stderr="")
        raise AssertionError(f"unexpected git call: {args}")

    monkeypatch.setattr(presubmit, "git", fake_git)

    files = presubmit.changed_files_from_commits(["merge_sha"], remote_name="origin")

    assert files == ["frontend/src/features/reminders/ReminderPanel.tsx"]
    assert diff_calls == [["-c", "core.quotepath=false", "diff", "--name-only", "--no-renames", f"{expected_base}..merge_sha"]]


def test_build_presubmit_plan_ignores_docs_only():
    plan = build_presubmit_plan(["docs/architecture/PROJECT_STRUCTURE.md", "README.md", "CHANGELOG.md"], root=presubmit.ROOT)
    assert not plan.has_python_checks
    assert not plan.has_frontend_checks


@pytest.mark.parametrize(
    ("changed_files", "expected_targets", "excluded_targets"),
    [
        (
            ["ai/llm/template/catalog/zh_CN/dialog.yaml"],
            {"test/unit/ai/llm/template", "test/unit/architecture"},
            {"test/unit/ai/llm", "test/unit/llm"},
        ),
        (
            ["ai/memory/hybrid.py"],
            {"test/unit/ai/memory", "test/unit/architecture"},
            set(),
        ),
        (
            ["application/ai_gateway/transcribe_asr.py"],
            {
                "test/unit/application/test_ai_gateway.py",
                "test/unit/application/test_ai_gateway_guards.py",
                "test/unit/frontend_bridge_core/test_ai_routes.py",
                "test/unit/architecture",
            },
            set(),
        ),
        (
            ["core/storage/sqlite_engine.py"],
            {"test/unit/core/storage", "test/unit/architecture"},
            set(),
        ),
        (
            ["frontend_bridge_core/routes/api.py"],
            {"test/unit/frontend_bridge_core", "test/unit/architecture"},
            set(),
        ),
        (
            ["scripts/presubmit.py"],
            {"test/unit/scripts"},
            {"test/unit/architecture"},
        ),
    ],
)
def test_build_presubmit_plan_python_modules(changed_files, expected_targets, excluded_targets):
    plan = build_presubmit_plan(changed_files, root=presubmit.ROOT)
    assert not plan.python_full
    assert not plan.has_frontend_checks
    for target in expected_targets:
        assert target in plan.python_targets
    for target in excluded_targets:
        assert target not in plan.python_targets


def test_build_presubmit_plan_direct_and_deleted_python_tests(tmp_path: Path):
    existing_test = tmp_path / "test" / "unit" / "demo" / "test_keep.py"
    existing_test.parent.mkdir(parents=True)
    existing_test.write_text("def test_ok():\n    pass\n", encoding="utf-8")

    direct_plan = build_presubmit_plan(["test/unit/demo/test_keep.py"], root=tmp_path)
    assert not direct_plan.python_full
    assert direct_plan.python_targets == ("test/unit/demo/test_keep.py",)

    deleted_plan = build_presubmit_plan(["test/unit/demo/test_removed.py"], root=tmp_path)
    assert not deleted_plan.python_full
    assert deleted_plan.python_targets == ("test/unit/demo",)


@pytest.mark.parametrize(
    "trigger",
    [
        "pytest.ini",
        "test/conftest.py",
        "requirements-dev.txt",
        "test/fixtures/sample_api.yaml",
        "custom_root_module.py",
    ],
)
def test_build_presubmit_plan_python_full_triggers(trigger):
    plan = build_presubmit_plan([trigger], root=presubmit.ROOT)
    assert plan.python_full
    assert plan.python_targets == ()


def test_build_presubmit_plan_frontend_tsx_css_entity_and_rust():
    tsx_plan = build_presubmit_plan(["frontend/src/features/reminders/ReminderPanel.tsx"], root=presubmit.ROOT)
    assert not tsx_plan.has_python_checks
    assert not tsx_plan.frontend_format_full
    assert tsx_plan.frontend_format_files == ("src/features/reminders/ReminderPanel.tsx",)
    assert tsx_plan.frontend_typecheck
    assert not tsx_plan.frontend_test_full
    assert set(tsx_plan.frontend_test_targets) == {"src/test/architecture", "src/test/features/reminders"}

    css_plan = build_presubmit_plan(["frontend/src/features/reminders/ReminderPanel.css"], root=presubmit.ROOT)
    assert css_plan.frontend_format_files == ("src/features/reminders/ReminderPanel.css",)
    assert not css_plan.frontend_typecheck
    assert css_plan.frontend_test_targets == ("src/test/features/reminders",)

    entity_plan = build_presubmit_plan(["frontend/src/entities/reminder/api.ts"], root=presubmit.ROOT)
    assert entity_plan.frontend_typecheck
    assert set(entity_plan.frontend_test_targets) == {
        "src/test/architecture",
        "src/test/entities/repositories",
        "src/test/features/reminders",
    }

    rust_plan = build_presubmit_plan(["frontend/src-tauri/src/p2p/client.rs"], root=presubmit.ROOT)
    assert not rust_plan.has_python_checks
    assert not rust_plan.has_frontend_checks


@pytest.mark.parametrize(
    ("changed_file", "expected_python_targets"),
    [
        (
            "frontend/src/shared/i18n/messages/en/remote.ts",
            {"test/unit/architecture/test_remote_error_i18n_contract.py"},
        ),
        (
            "frontend/src/shared/config/generatedProviderSpecs.json",
            {"test/unit/config/test_provider_specs.py"},
        ),
        (
            "frontend/src-tauri/runtime_manifest.json",
            {
                "test/unit/core/runtime_env/test_runtime_manifest_contract.py",
                "test/unit/frontend_bridge_core/test_frontend_runtime_check.py",
                "test/unit/scripts/test_release_version_contract.py",
            },
        ),
        (
            "frontend/src-tauri/src/runtime/manifest.rs",
            {"test/unit/core/runtime_env/test_runtime_manifest_contract.py"},
        ),
        (
            "frontend/src-tauri/src/runtime/manifest_network.rs",
            {"test/unit/core/runtime_env/test_runtime_manifest_contract.py"},
        ),
        (
            "frontend/src-tauri/tauri.conf.json",
            {
                "test/unit/scripts/test_release_version_contract.py",
                "test/unit/scripts/test_windows_installer_contract.py",
            },
        ),
        (
            "frontend/src-tauri/windows/installer.nsi",
            {"test/unit/scripts/test_windows_installer_contract.py"},
        ),
        (
            "frontend/scripts/test-msi-nsis-migration.ps1",
            {"test/unit/scripts/test_windows_installer_contract.py"},
        ),
        (
            "frontend/pnpm-lock.yaml",
            {"test/unit/scripts/test_windows_installer_contract.py"},
        ),
        (
            "frontend/src-tauri/runtime_sources.json",
            {"test/unit/tools/test_portable_ci_and_upload.py"},
        ),
        (
            "frontend/src-tauri/android/build.gradle.kts",
            {"test/unit/scripts/test_android_release_workflow.py"},
        ),
    ],
)
def test_build_presubmit_plan_cross_stack_python_contracts(changed_file, expected_python_targets):
    plan = build_presubmit_plan([changed_file], root=presubmit.ROOT)
    assert expected_python_targets.issubset(set(plan.python_targets))


@pytest.mark.parametrize(
    ("workflow_file", "expected_python_targets"),
    [
        (
            ".github/workflows/release.yml",
            {
                "test/unit/scripts/test_release_version_contract.py",
                "test/unit/scripts/test_release_cherry_pick_command.py",
                "test/unit/scripts/test_windows_installer_contract.py",
            },
        ),
        (
            ".github/workflows/tauri-desktop.yml",
            {
                "test/unit/scripts/test_windows_installer_contract.py",
                "test/unit/scripts/test_release_version_contract.py",
            },
        ),
        (
            ".github/workflows/portable-artifacts.yml",
            {
                "test/unit/tools/test_portable_ci_and_upload.py",
                "test/unit/tools/test_portable_review_fixes.py",
            },
        ),
        (
            ".github/workflows/android-release.yml",
            {"test/unit/scripts/test_android_release_workflow.py"},
        ),
        (
            ".github/workflows/test.yml",
            {"test/unit/scripts"},
        ),
    ],
)
def test_build_presubmit_plan_workflow_contract_targets(workflow_file, expected_python_targets):
    plan = build_presubmit_plan([workflow_file], root=presubmit.ROOT)
    assert not plan.python_full
    assert set(plan.python_targets) == expected_python_targets


@pytest.mark.parametrize("trigger", ["frontend/package.json", "frontend/vite.config.ts", "frontend/src/test/setup.ts"])
def test_build_presubmit_plan_frontend_global_triggers(trigger):
    plan = build_presubmit_plan([trigger], root=presubmit.ROOT)
    assert plan.frontend_typecheck
    assert plan.frontend_test_full
    assert plan.frontend_test_targets == ()


def test_build_presubmit_plan_prunes_nested_and_skips_empty_dirs(tmp_path: Path):
    # Real repo pruning: ai/llm/chat_loop.py adds test/unit/ai/llm which subsumes test_dialog_repair.py.
    pruned = build_presubmit_plan(
        ["ai/llm/chat_loop.py", "test/unit/ai/llm/test_dialog_repair.py"],
        root=presubmit.ROOT,
    )
    assert "test/unit/ai/llm" in pruned.python_targets
    assert "test/unit/ai/llm/test_dialog_repair.py" not in pruned.python_targets

    # Empty test/unit/plugins/ dir must not be emitted.
    (tmp_path / "test" / "unit" / "plugins").mkdir(parents=True)
    (tmp_path / "test" / "unit" / "plugin_system").mkdir(parents=True)
    (tmp_path / "test" / "unit" / "plugin_system" / "test_reg.py").write_text("def test_x():\n    pass\n", encoding="utf-8")
    (tmp_path / "test" / "unit" / "architecture").mkdir(parents=True)
    (tmp_path / "test" / "unit" / "architecture" / "test_arch.py").write_text("def test_a():\n    pass\n", encoding="utf-8")
    empty_filtered = build_presubmit_plan(["plugin_system/registry.py"], root=tmp_path)
    assert "test/unit/plugins" not in empty_filtered.python_targets
    assert set(empty_filtered.python_targets) == {"test/unit/architecture", "test/unit/plugin_system"}


def test_pre_push_python_only_skips_pnpm_and_runs_scoped_pytest(monkeypatch):
    executed: list[tuple[str, list[str], Path]] = []
    lfs_calls: list[tuple[str, str]] = []

    monkeypatch.delenv("SKIP_PRESUBMIT", raising=False)
    monkeypatch.delenv("SHINSEKAI_PRESUBMIT_FULL", raising=False)
    monkeypatch.setattr(presubmit.shutil, "which", lambda _name: None)
    monkeypatch.setattr(presubmit, "commits_from_pre_push_input", lambda _r, _i: ["sha1"])
    monkeypatch.setattr(presubmit, "validate_commit_titles", lambda _c: 0)
    monkeypatch.setattr(presubmit, "changed_files_from_commits", lambda _c, remote_name="": ["scripts/presubmit.py"])
    monkeypatch.setattr(presubmit, "run_check", lambda label, cmd, cwd: executed.append((label, cmd, cwd)) or 0)
    monkeypatch.setattr(presubmit, "run_git_lfs_pre_push", lambda r, u, _i: lfs_calls.append((r, u)) or 0)

    rc = presubmit.pre_push("origin", "https://example.invalid/repo.git", "refs/heads/t sha1 refs/heads/t sha0\n")

    assert rc == 0
    assert lfs_calls == [("origin", "https://example.invalid/repo.git")]
    assert len(executed) == 1
    assert executed[0][0] == "Python tests (scoped)"
    assert executed[0][1][-1] == "test/unit/scripts"
    assert executed[0][2] == presubmit.ROOT


def test_pre_push_frontend_only_skips_pytest(monkeypatch):
    executed: list[tuple[str, list[str], Path]] = []

    monkeypatch.delenv("SKIP_PRESUBMIT", raising=False)
    monkeypatch.delenv("SHINSEKAI_PRESUBMIT_FULL", raising=False)
    monkeypatch.setattr(presubmit.shutil, "which", lambda name: "pnpm" if name == "pnpm" else None)
    monkeypatch.setattr(presubmit, "commits_from_pre_push_input", lambda _r, _i: ["sha1"])
    monkeypatch.setattr(presubmit, "validate_commit_titles", lambda _c: 0)
    monkeypatch.setattr(
        presubmit,
        "changed_files_from_commits",
        lambda _c, remote_name="": ["frontend/src/features/reminders/ReminderPanel.tsx"],
    )
    monkeypatch.setattr(presubmit, "run_check", lambda label, cmd, cwd: executed.append((label, cmd, cwd)) or 0)
    monkeypatch.setattr(presubmit, "run_git_lfs_pre_push", lambda *_args: 0)

    rc = presubmit.pre_push("origin", "https://example.invalid/repo.git", "refs/heads/t sha1 refs/heads/t sha0\n")

    assert rc == 0
    assert [label for label, _, _ in executed] == [
        "Frontend format (scoped)",
        "Frontend type check",
        "Frontend unit tests (scoped)",
    ]
    assert executed[0][1] == ["pnpm", "exec", "prettier", "--check", "--ignore-unknown", "src/features/reminders/ReminderPanel.tsx"]
    assert executed[1][1] == ["pnpm", "lint:types"]
    assert executed[2][1] == ["pnpm", "exec", "vitest", "run", "src/test/architecture", "src/test/features/reminders"]


def test_pre_push_skips_checks_for_docs_only_and_branch_deletion(monkeypatch):
    executed: list[tuple[str, list[str], Path]] = []
    lfs_calls: list[str] = []

    monkeypatch.delenv("SKIP_PRESUBMIT", raising=False)
    monkeypatch.delenv("SHINSEKAI_PRESUBMIT_FULL", raising=False)
    monkeypatch.setattr(presubmit, "run_check", lambda label, cmd, cwd: executed.append((label, cmd, cwd)) or 0)
    monkeypatch.setattr(presubmit, "run_git_lfs_pre_push", lambda r, *_args: lfs_calls.append(r) or 0)

    # Branch deletion
    rc_delete = presubmit.pre_push(
        "origin",
        "https://example.invalid/repo.git",
        f"refs/heads/old {presubmit.ZERO_SHA} refs/heads/old deadbeef\n",
    )
    assert rc_delete == 0
    assert executed == []

    # Docs-only branch push
    monkeypatch.setattr(presubmit, "commits_from_pre_push_input", lambda _r, _i: ["sha1"])
    monkeypatch.setattr(presubmit, "validate_commit_titles", lambda _c: 0)
    monkeypatch.setattr(presubmit, "changed_files_from_commits", lambda _c, remote_name="": ["docs/GUIDE.md"])
    rc_docs = presubmit.pre_push("origin", "https://example.invalid/repo.git", "refs/heads/docs sha1 refs/heads/docs sha0\n")
    assert rc_docs == 0
    assert executed == []
    assert lfs_calls == ["origin", "origin"]


def test_pre_push_env_override_forces_full_checks(monkeypatch):
    executed: list[tuple[str, list[str], Path]] = []

    monkeypatch.delenv("SKIP_PRESUBMIT", raising=False)
    monkeypatch.setenv("SHINSEKAI_PRESUBMIT_FULL", "1")
    monkeypatch.setattr(presubmit.shutil, "which", lambda name: "pnpm" if name == "pnpm" else None)
    monkeypatch.setattr(presubmit, "commits_from_pre_push_input", lambda _r, _i: ["sha1"])
    monkeypatch.setattr(presubmit, "validate_commit_titles", lambda _c: 0)
    monkeypatch.setattr(presubmit, "run_check", lambda label, cmd, cwd: executed.append((label, cmd, cwd)) or 0)
    monkeypatch.setattr(presubmit, "run_git_lfs_pre_push", lambda *_args: 0)

    rc = presubmit.pre_push("origin", "https://example.invalid/repo.git", "refs/heads/t sha1 refs/heads/t sha0\n")

    assert rc == 0
    assert [label for label, _, _ in executed] == [
        "Python tests (full)",
        "Frontend format (full)",
        "Frontend type check",
        "Frontend unit tests (full)",
    ]


def test_presubmit_script_runs_directly_without_pythonpath_error():
    proc = subprocess.run(
        [sys.executable, str(presubmit.ROOT / "scripts" / "presubmit.py"), "pre-push", "origin", "https://example.invalid/repo.git"],
        cwd=presubmit.ROOT,
        input="",
        text=True,
        capture_output=True,
    )
    assert proc.returncode == 0, proc.stderr
