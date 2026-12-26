use super::*;

#[test]
fn pip_index_urls_honor_explicit_source_preference() {
    let manifest = RuntimeManifest {
        version: "2.0.1".to_string(),
        schema: Some(2),
        required_modules: Vec::new(),
        profiles: HashMap::new(),
        probes: ProbeConfig::default(),
        pip_indexes: PipIndexConfig {
            official: Some("https://official.example/simple/".to_string()),
            official_urls: Vec::new(),
            china: Some("https://china.example/simple/".to_string()),
            china_urls: vec!["https://china-backup.example/simple/".to_string()],
        },
    };

    assert_eq!(
        pip_index_urls_for_source_values(
            &manifest,
            Some("official"),
            false,
            None,
            None,
            None,
            None
        ),
        vec!["https://official.example/simple/".to_string()]
    );
    assert_eq!(
        pip_index_urls_for_source_values(&manifest, Some("china"), false, None, None, None, None),
        vec![
            "https://china.example/simple/".to_string(),
            "https://china-backup.example/simple/".to_string(),
        ]
    );
}

#[test]
fn pip_index_urls_respect_user_pip_configuration() {
    let manifest = RuntimeManifest {
        version: "2.0.1".to_string(),
        schema: Some(2),
        required_modules: Vec::new(),
        profiles: HashMap::new(),
        probes: ProbeConfig::default(),
        pip_indexes: PipIndexConfig::default(),
    };

    assert_eq!(
        pip_index_urls_for_source_values(&manifest, Some("china"), true, None, None, None, None),
        Vec::<String>::new()
    );
}

#[test]
fn pip_index_urls_allow_shinsekai_override() {
    let manifest = RuntimeManifest {
        version: "2.0.1".to_string(),
        schema: Some(2),
        required_modules: Vec::new(),
        profiles: HashMap::new(),
        probes: ProbeConfig::default(),
        pip_indexes: PipIndexConfig::default(),
    };

    assert_eq!(
        pip_index_urls_for_source_values(
            &manifest,
            Some("china"),
            false,
            Some(" https://mirror.example/simple/ "),
            Some("https://mirror-b.example/simple/, https://mirror.example/simple/"),
            None,
            None,
        ),
        vec![
            "https://mirror.example/simple/".to_string(),
            "https://mirror-b.example/simple/".to_string(),
        ]
    );
}

#[test]
fn pip_index_urls_follow_python_mirror_region() {
    let manifest = RuntimeManifest {
        version: "2.0.1".to_string(),
        schema: Some(2),
        required_modules: Vec::new(),
        profiles: HashMap::new(),
        probes: ProbeConfig::default(),
        pip_indexes: PipIndexConfig {
            official: Some("https://official.example/simple/".to_string()),
            official_urls: Vec::new(),
            china: Some("https://china.example/simple/".to_string()),
            china_urls: vec!["https://china-backup.example/simple/".to_string()],
        },
    };

    assert_eq!(
        pip_index_urls_for_source_values(&manifest, None, false, None, None, None, Some("global")),
        vec!["https://official.example/simple/".to_string()]
    );
    assert_eq!(
        pip_index_urls_for_source_values(&manifest, None, false, None, None, None, Some("china")),
        vec![
            "https://china.example/simple/".to_string(),
            "https://china-backup.example/simple/".to_string(),
            "https://official.example/simple/".to_string(),
        ]
    );
}

#[test]
fn pip_index_urls_runtime_source_overrides_python_mirror_region() {
    let manifest = RuntimeManifest {
        version: "2.0.1".to_string(),
        schema: Some(2),
        required_modules: Vec::new(),
        profiles: HashMap::new(),
        probes: ProbeConfig::default(),
        pip_indexes: PipIndexConfig {
            official: Some("https://official.example/simple/".to_string()),
            official_urls: Vec::new(),
            china: Some("https://china.example/simple/".to_string()),
            china_urls: Vec::new(),
        },
    };

    assert_eq!(
        pip_index_urls_for_source_values(
            &manifest,
            None,
            false,
            None,
            None,
            Some("china"),
            Some("global")
        ),
        vec!["https://china.example/simple/".to_string()]
    );
    assert_eq!(
        pip_index_urls_for_source_values(
            &manifest,
            None,
            false,
            None,
            None,
            Some("official"),
            Some("china")
        ),
        vec!["https://official.example/simple/".to_string()]
    );
}

#[test]
fn runtime_requirements_include_profile_python_range() {
    let mut profiles = HashMap::new();
    profiles.insert(
        DEFAULT_PROFILE.to_string(),
        RuntimeProfile {
            python: Some(">=3.10,<3.14".to_string()),
            imports: vec!["yaml".to_string()],
            requirements: Some("requirements-runtime-core.txt".to_string()),
            bridge_check: Some(true),
            extends: None,
        },
    );
    let manifest = RuntimeManifest {
        version: "2.0.1".to_string(),
        schema: Some(2),
        required_modules: Vec::new(),
        profiles,
        probes: ProbeConfig::default(),
        pip_indexes: PipIndexConfig::default(),
    };

    let requirements = runtime_requirements(Path::new("."), Some(&manifest), DEFAULT_PROFILE);

    assert_eq!(requirements.python.as_deref(), Some(">=3.10,<3.14"));
}

#[test]
fn runtime_requirements_preserve_profile_metadata_when_imports_use_manifest_fallback() {
    let mut profiles = HashMap::new();
    profiles.insert(
        "compat".to_string(),
        RuntimeProfile {
            python: Some(">=3.11,<3.13".to_string()),
            bridge_check: Some(false),
            ..RuntimeProfile::default()
        },
    );
    let manifest = RuntimeManifest {
        version: "2.0.1".to_string(),
        schema: Some(2),
        required_modules: vec!["yaml".to_string(), "requests".to_string()],
        profiles,
        probes: ProbeConfig::default(),
        pip_indexes: PipIndexConfig::default(),
    };

    let requirements = runtime_requirements(Path::new("."), Some(&manifest), "compat");

    assert_eq!(requirements.python.as_deref(), Some(">=3.11,<3.13"));
    assert!(!requirements.bridge_check);
    assert_eq!(requirements.imports, vec!["yaml", "requests"]);
    assert_eq!(requirements.requirements_file, DEFAULT_REQUIREMENTS_FILE);
}

#[test]
fn load_manifest_supports_packaged_root_and_dev_source_layout() {
    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let root = std::env::temp_dir().join(format!("shinsekai-manifest-layout-{nonce}"));
    let dev_root = root.join("dev");
    let dev_manifest = dev_root
        .join("frontend")
        .join("src-tauri")
        .join(MANIFEST_FILE);
    fs::create_dir_all(dev_manifest.parent().unwrap()).unwrap();
    fs::write(&dev_manifest, r#"{"version":"dev-layout"}"#).unwrap();

    let pkg_root = root.join("packaged");
    fs::create_dir_all(&pkg_root).unwrap();
    fs::write(pkg_root.join(MANIFEST_FILE), r#"{"version":"pkg-layout"}"#).unwrap();

    assert_eq!(load_manifest(&dev_root).unwrap().version, "dev-layout");
    assert_eq!(load_manifest(&pkg_root).unwrap().version, "pkg-layout");

    let _ = fs::remove_dir_all(root);
}

#[test]
fn default_manifest_fallbacks_exclude_aliyun_and_cap_python_below_314() {
    assert!(!CHINA_PIP_INDEX_URLS
        .iter()
        .any(|url| url.contains("aliyun")));
    let requirements = runtime_requirements(Path::new("."), None, DEFAULT_PROFILE);
    assert_eq!(
        requirements.python.as_deref(),
        Some(DEFAULT_PYTHON_REQUIREMENT)
    );
    assert_eq!(DEFAULT_PYTHON_REQUIREMENT, ">=3.10,<3.14");
}
