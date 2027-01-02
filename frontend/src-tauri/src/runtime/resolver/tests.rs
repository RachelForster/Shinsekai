use super::*;
use crate::runtime::python_probe::PythonKind;
use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
    time::SystemTime,
};

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

static NEXT_TEMP_DIR_ID: AtomicU64 = AtomicU64::new(0);

fn python_install(kind: PythonKind) -> PythonInstall {
    PythonInstall {
        id: "python-test".to_string(),
        executable: PathBuf::from("/tmp/python"),
        label: "Python test".to_string(),
        kind,
        version: Some("3.11.9".to_string()),
        major: Some(3),
        minor: Some(11),
        arch: Some(current_arch().to_string()),
        platform: None,
        prefix: None,
        base_prefix: None,
        is_venv: false,
        is_conda: false,
        conda_env: None,
        has_pip: true,
        has_venv: true,
        has_ensurepip: true,
        externally_managed: false,
        probe_error: None,
        priority: 0,
    }
}

#[test]
fn python_version_satisfies_profile_range() {
    assert!(python_version_satisfies((3, 10, 0), ">=3.10,<3.14"));
    assert!(python_version_satisfies((3, 13, 7), ">=3.10,<3.14"));
    assert!(!python_version_satisfies((3, 9, 18), ">=3.10,<3.14"));
    assert!(!python_version_satisfies((3, 14, 0), ">=3.10,<3.14"));
}

#[test]
fn python_version_parser_accepts_patch_suffixes() {
    assert_eq!(parse_python_version("3.11.9+20240107"), Some((3, 11, 9)));
    assert_eq!(parse_python_version("3.12"), Some((3, 12, 0)));
}

#[test]
fn python_version_satisfies_default_minimum() {
    assert!(python_version_satisfies((3, 10, 0), ">=3.10"));
    assert!(!python_version_satisfies((3, 9, 19), ">=3.10"));
}

#[test]
fn python_version_error_rejects_python_314_when_requirement_is_omitted() {
    let mut py314 = python_install(PythonKind::Managed);
    py314.version = Some("3.14.0".to_string());
    py314.major = Some(3);
    py314.minor = Some(14);

    let err = python_version_error(&py314, None).expect("Python 3.14 must be rejected");
    assert!(err.contains(">=3.10,<3.14"));
}

#[test]
fn missing_core_deps_repair_actions_match_runtime_ownership() {
    let managed = python_install(PythonKind::Managed);
    assert_eq!(
        missing_core_deps_actions(&managed),
        vec![RuntimeRepairActionKind::InstallRuntimeDeps]
    );
}

#[test]
fn managed_python_without_ensurepip_can_use_existing_pip() {
    let mut install = python_install(PythonKind::Managed);
    install.has_venv = true;
    install.has_ensurepip = false;

    assert_eq!(
        missing_core_deps_actions(&install),
        vec![RuntimeRepairActionKind::InstallRuntimeDeps]
    );
}

#[test]
fn externally_managed_python_does_not_offer_in_place_dependency_install() {
    let mut install = python_install(PythonKind::Managed);
    install.externally_managed = true;

    assert!(missing_core_deps_actions(&install).is_empty());
}

#[test]
fn managed_python_without_ensurepip_can_still_offer_in_place_dependency_install() {
    let mut install = python_install(PythonKind::Managed);
    install.has_venv = true;
    install.has_ensurepip = false;
    install.has_pip = true;

    assert_eq!(
        missing_core_deps_actions(&install),
        vec![RuntimeRepairActionKind::InstallRuntimeDeps]
    );
}

#[test]
fn python_without_pip_can_offer_in_place_install_when_ensurepip_is_available() {
    let mut install = python_install(PythonKind::Managed);
    install.has_pip = false;
    install.has_ensurepip = true;

    assert_eq!(
        missing_core_deps_actions(&install),
        vec![RuntimeRepairActionKind::InstallRuntimeDeps]
    );
}

#[test]
fn rosetta_warning_is_diagnostic_only_for_intel_python_under_translated_macos_process() {
    let warning = macos_rosetta_warning_for("x64", Some("x86_64"), true)
        .expect("translated x64 app with Intel Python should warn");

    assert!(warning.contains("Rosetta"));
    assert!(warning.contains("native arm64"));
}

#[test]
fn rosetta_warning_is_skipped_for_native_or_arch_mismatched_contexts() {
    assert!(macos_rosetta_warning_for("x64", Some("x86_64"), false).is_none());
    assert!(macos_rosetta_warning_for("arm64", Some("arm64"), false).is_none());
    assert!(macos_rosetta_warning_for("x64", Some("arm64"), true).is_none());
    assert!(macos_rosetta_warning_for("x64", None, true).is_none());
}

#[test]
fn recommended_action_prefers_installing_into_the_bundled_runtime() {
    let candidates = vec![
        runtime_candidate_with_actions(
            "runtime",
            vec![RuntimeRepairActionKind::InstallRuntimeDeps],
        ),
        runtime_candidate_with_actions("broken", Vec::new()),
    ];

    assert_eq!(
        recommended_action(&candidates, None),
        Some(RuntimeRepairActionKind::InstallRuntimeDeps)
    );
}

#[test]
fn install_dir_runtime_view_uses_fixed_candidate_id_without_full_probe() {
    let temp_root = unique_temp_dir("runtime-fixed-view");
    let python = temp_root.join("runtime").join("bin").join("python3");
    fs::create_dir_all(python.parent().unwrap()).unwrap();
    fs::write(&python, "").unwrap();

    let view = install_dir_runtime_view(&temp_root);

    assert_eq!(
        view.selected_candidate_id.as_deref(),
        Some(INSTALL_DIR_RUNTIME_ID)
    );
    assert_eq!(view.candidates.len(), 1);
    assert_eq!(view.candidates[0].id, INSTALL_DIR_RUNTIME_ID);
    assert_eq!(view.candidates[0].status, RuntimeCandidateStatus::Ready);
    assert_eq!(view.candidates[0].path, python.display().to_string());

    let _ = fs::remove_dir_all(temp_root);
}

#[cfg(unix)]
#[test]
fn bridge_check_uses_requested_profile() {
    let temp_root = unique_temp_dir("runtime-bridge-profile");
    fs::create_dir_all(&temp_root).unwrap();
    fs::write(temp_root.join("frontend_bridge.py"), "").unwrap();
    fs::write(temp_root.join("requirements-runtime-core.txt"), "").unwrap();
    let arg_log = temp_root.join("args.txt");
    let fake_python = temp_root.join("python");
    fs::write(
            &fake_python,
            format!(
                "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{}'\nprintf '{{\"missingDistributions\":[],\"message\":\"ok\"}}\\n'\n",
                arg_log.display()
            ),
        )
        .unwrap();
    let mut permissions = fs::metadata(&fake_python).unwrap().permissions();
    permissions.set_mode(0o755);
    fs::set_permissions(&fake_python, permissions).unwrap();

    let report = check_bridge_runtime(
        &fake_python,
        &temp_root,
        "full",
        "requirements-runtime-core.txt",
    );

    assert!(report.ok, "{report:?}");
    let args = fs::read_to_string(&arg_log).unwrap();
    let lines = args.lines().collect::<Vec<_>>();
    assert!(lines.contains(&"--requirements-only"));
    let profile_index = lines
        .iter()
        .position(|line| *line == "--profile")
        .expect("profile flag should be passed");
    assert_eq!(lines.get(profile_index + 1), Some(&"full"));

    let _ = fs::remove_dir_all(temp_root);
}

fn unique_temp_dir(name: &str) -> PathBuf {
    let seq = NEXT_TEMP_DIR_ID.fetch_add(1, Ordering::Relaxed);
    let nonce = SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir().join(format!(
        "shinsekai-{name}-{}-{seq}-{nonce}",
        std::process::id()
    ))
}

fn runtime_candidate_with_actions(
    id: &str,
    repair_actions: Vec<RuntimeRepairActionKind>,
) -> RuntimeCandidateView {
    RuntimeCandidateView {
        id: id.to_string(),
        python_id: Some(id.to_string()),
        label: id.to_string(),
        path: format!("/tmp/{id}"),
        display_path: format!("/tmp/{id}"),
        kind: RuntimeKind::Managed,
        version: Some("3.11.9".to_string()),
        status: RuntimeCandidateStatus::MissingCoreDeps,
        message: None,
        score: 0,
        selected: false,
        managed: false,
        missing_packages: Vec::new(),
        missing_imports: Vec::new(),
        python_version: None,
        warnings: Vec::new(),
        repair_actions,
    }
}
