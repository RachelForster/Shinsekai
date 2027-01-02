"""Resolve release metadata and signing mode for Android CI builds."""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
RELEASE_TAG_RE = re.compile(r"^v\d+\.\d+\.\d+(-rc\.\d+)?$")
SIGNING_INPUT_NAMES = (
    "ANDROID_KEYSTORE_BASE64",
    "ANDROID_KEYSTORE_PASSWORD",
    "ANDROID_KEY_ALIAS",
    "ANDROID_KEY_PASSWORD",
)
REQUIRED_ANDROID_BUILD_FILES = (
    "mobile_bridge.py",
    "requirements-runtime-mobile-ai.txt",
    "scripts/build_android_wheels.py",
    "scripts/android/verify_apk.py",
    "frontend/scripts/prepare-android-project.mjs",
    "frontend/src-tauri/android/build.gradle.kts",
    "frontend/src-tauri/android/app/build.gradle.kts",
    "frontend/src-tauri/tauri.android.conf.json",
)


def _verify_android_build_support(
    source_root: Path,
    *,
    tag: str = "",
    target_sha: str = "",
) -> None:
    """Verify the target source tree contains the files needed to build Android APKs."""
    if not source_root.is_dir():
        raise ValueError(f"Target source root does not exist: {source_root}")

    missing = [
        rel for rel in REQUIRED_ANDROID_BUILD_FILES if not (source_root / rel).is_file()
    ]
    if not missing:
        return

    target_label = f"tag {tag}" if tag else "selected ref"
    trimmed_sha = target_sha.strip()
    sha_suffix = f" ({trimmed_sha[:12]})" if trimmed_sha else ""
    raise ValueError(
        f"Target {target_label}{sha_suffix} does not support Android APK builds "
        f"(missing: {', '.join(missing)}). "
        "Publish Android releases from a tag cut after Android build support was added, "
        "or leave release_tag empty / set publish_release=false for a build-only branch APK artifact."
    )


def _read_and_verify_version(source_root: Path) -> str:
    raw_version = (source_root / "VERSION").read_text(encoding="utf-8").splitlines()[0].strip()
    clean_version = raw_version.removeprefix("v").removesuffix("-dev")
    pkg_version = json.loads(
        (source_root / "frontend" / "package.json").read_text(encoding="utf-8")
    )["version"]
    if clean_version != pkg_version:
        raise ValueError(
            f"VERSION ({clean_version}) must match frontend/package.json ({pkg_version})."
        )
    return clean_version


def _parse_bool_flag(raw: str, *, name: str) -> bool:
    normalized = str(raw).strip().lower()
    if normalized == "true":
        return True
    if normalized == "false":
        return False
    raise ValueError(f"Invalid {name} boolean value: {raw!r}")


def resolve_android_release_plan(
    *,
    source_root: Path = REPO_ROOT,
    target_sha: str = "",
    event_name: str,
    ref_name: str = "",
    github_ref: str = "",
    input_release_tag: str = "",
    input_publish_release: str = "true",
    input_prerelease: str = "true",
    has_keystore_base64: bool = False,
    has_keystore_password: bool = False,
    has_key_alias: bool = False,
    has_key_password: bool = False,
) -> dict[str, str]:
    """Compute validated Android release workflow outputs and signing mode."""
    is_dispatch = event_name == "workflow_dispatch"

    if is_dispatch:
        tag = (input_release_tag or "").strip()
        publish_flag = _parse_bool_flag(
            input_publish_release or "true", name="publish_release"
        )
        if not publish_flag or not tag:
            publish_release = False
            tag = ""
            prerelease = True
        else:
            publish_release = True
            prerelease = _parse_bool_flag(
                input_prerelease or "true", name="prerelease"
            )
    else:
        tag = (ref_name or github_ref.removeprefix("refs/tags/")).strip()
        if not tag:
            raise ValueError("Release tag is required for non-dispatch events.")
        publish_release = True
        prerelease = "-rc." in tag

    _verify_android_build_support(source_root, tag=tag, target_sha=target_sha)
    clean_version = _read_and_verify_version(source_root)

    notes_path = ""
    if publish_release:
        if not RELEASE_TAG_RE.match(tag):
            raise ValueError(
                f"Invalid release tag: {tag!r}. Expected vX.Y.Z or vX.Y.Z-rc.N."
            )
        if "-rc." in tag and not prerelease:
            raise ValueError("RC tags must remain prereleases, not latest.")
        base_tag = re.sub(r"-rc\.\d+$", "", tag)
        if base_tag != f"v{clean_version}":
            raise ValueError(
                f"Release tag ({tag}) must match VERSION ({clean_version}). "
                "Run pnpm sync:version before releasing."
            )
        is_stable_tag = "-rc." not in tag
        notes_rel = f"docs/releases/{clean_version}.md"
        notes_file = source_root / notes_rel
        has_notes = notes_file.is_file() and bool(
            notes_file.read_text(encoding="utf-8").strip()
        )
        if (is_stable_tag or not prerelease) and not has_notes:
            raise ValueError(f"Missing release notes: {notes_rel}")
        notes_path = notes_rel if has_notes else ""
        make_latest = "false" if prerelease else "true"
    else:
        make_latest = "false"

    configured_flags = {
        "ANDROID_KEYSTORE_BASE64": bool(has_keystore_base64),
        "ANDROID_KEYSTORE_PASSWORD": bool(has_keystore_password),
        "ANDROID_KEY_ALIAS": bool(has_key_alias),
        "ANDROID_KEY_PASSWORD": bool(has_key_password),
    }
    present_count = sum(1 for present in configured_flags.values() if present)
    missing_inputs = [
        name for name, present in configured_flags.items() if not present
    ]
    if present_count == len(SIGNING_INPUT_NAMES):
        signing_mode = "release"
    elif present_count > 0:
        raise ValueError(
            "Incomplete Android signing configuration; missing: "
            + ", ".join(missing_inputs)
        )
    elif publish_release and "-rc." not in tag:
        raise ValueError(
            "Stable Android release tags require official signing configuration: "
            + ", ".join(SIGNING_INPUT_NAMES)
        )
    else:
        signing_mode = "fallback"

    return {
        "version": clean_version,
        "tag": tag,
        "publish_release": "true" if publish_release else "false",
        "prerelease": "true" if prerelease else "false",
        "make_latest": make_latest,
        "signing_mode": signing_mode,
        "notes_path": notes_path,
    }


def _env_flag(name: str) -> bool:
    return os.environ.get(name, "").strip().lower() == "true"


def main(argv: list[str] | None = None) -> int:
    """CLI entry point for resolving Android release plan outputs."""
    env_source_root = os.environ.get("TARGET_SOURCE_ROOT", "").strip()
    default_source_root = Path(env_source_root) if env_source_root else REPO_ROOT
    default_target_sha = os.environ.get("TARGET_SHA", "").strip()

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--source-root",
        type=Path,
        default=default_source_root,
        help="Target repository worktree to validate and read release metadata from.",
    )
    parser.add_argument(
        "--target-sha",
        default=default_target_sha,
        help="Resolved git commit SHA of the target source tree.",
    )
    args = parser.parse_args(argv)

    try:
        outputs = resolve_android_release_plan(
            source_root=args.source_root.resolve(),
            target_sha=args.target_sha.strip(),
            event_name=os.environ.get("EVENT_NAME", "workflow_dispatch"),
            ref_name=os.environ.get("REF_NAME", ""),
            github_ref=os.environ.get("GITHUB_REF", ""),
            input_release_tag=os.environ.get("INPUT_RELEASE_TAG", ""),
            input_publish_release=os.environ.get("INPUT_PUBLISH_RELEASE", "true"),
            input_prerelease=os.environ.get("INPUT_PRERELEASE", "true"),
            has_keystore_base64=_env_flag("HAS_ANDROID_KEYSTORE_BASE64"),
            has_keystore_password=_env_flag("HAS_ANDROID_KEYSTORE_PASSWORD"),
            has_key_alias=_env_flag("HAS_ANDROID_KEY_ALIAS"),
            has_key_password=_env_flag("HAS_ANDROID_KEY_PASSWORD"),
        )
    except ValueError as exc:
        print(f"android plan error: {exc}", file=sys.stderr)
        return 1

    if outputs["signing_mode"] == "fallback":
        print(
            "::warning::Android release signing configuration is not set; "
            "using ephemeral fallback testkey signing."
        )

    github_output = os.environ.get("GITHUB_OUTPUT", "").strip()
    if github_output:
        with open(github_output, "a", encoding="utf-8") as fh:
            for key, value in outputs.items():
                fh.write(f"{key}={value}\n")
    else:
        print(json.dumps(outputs, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
