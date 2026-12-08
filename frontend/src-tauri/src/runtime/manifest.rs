use std::{
    collections::HashMap,
    env,
    error::Error,
    fs,
    path::{Path, PathBuf},
};

use serde::Deserialize;

use super::manifest_network::{
    default_china_pip_index, default_china_pip_indexes, default_official_pip_index,
};
#[cfg(test)]
use super::manifest_network::{pip_index_urls_for_source_values, CHINA_PIP_INDEX_URLS};

pub use super::manifest_network::pip_index_urls_for_source;

pub type RuntimeResult<T> = Result<T, Box<dyn Error>>;

pub const DEFAULT_PROFILE: &str = "desktop-core";
pub const DEFAULT_PYTHON_REQUIREMENT: &str = ">=3.10,<3.14";
pub const MANIFEST_FILE: &str = "runtime_manifest.json";
const DEFAULT_REQUIRED_IMPORTS: &[&str] = &[
    "yaml",
    "pydantic",
    "requests",
    "numpy",
    "openai",
    "opencc",
    "google.genai",
    "anthropic",
    "tiktoken",
    "PIL",
    "pygame",
];
const DEFAULT_REQUIREMENTS_FILE: &str = "requirements-runtime-core.txt";
const FALLBACK_REQUIREMENTS_FILE: &str = "requirements.txt";

#[derive(Clone, Debug, Default)]
pub struct RuntimeRequirements {
    pub imports: Vec<String>,
    pub python: Option<String>,
    pub requirements_file: String,
    pub bridge_check: bool,
}

#[derive(Clone, Debug, Deserialize)]
pub struct RuntimeManifest {
    #[allow(dead_code)]
    pub version: String,
    #[serde(default)]
    #[allow(dead_code)]
    pub schema: Option<u32>,
    #[serde(default)]
    pub required_modules: Vec<String>,
    #[serde(default)]
    pub profiles: HashMap<String, RuntimeProfile>,
    #[serde(default)]
    pub probes: ProbeConfig,
    #[serde(default)]
    pub pip_indexes: PipIndexConfig,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct RuntimeProfile {
    #[serde(default)]
    pub extends: Option<String>,
    #[serde(default, rename = "python")]
    pub python: Option<String>,
    #[serde(default)]
    pub imports: Vec<String>,
    #[serde(default)]
    pub requirements: Option<String>,
    #[serde(default)]
    pub bridge_check: Option<bool>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct ProbeConfig {
    #[serde(default)]
    pub official: Vec<String>,
    #[serde(default)]
    pub china: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct PipIndexConfig {
    #[serde(default = "default_official_pip_index")]
    pub official: Option<String>,
    #[serde(default)]
    pub official_urls: Vec<String>,
    #[serde(default = "default_china_pip_index")]
    pub china: Option<String>,
    #[serde(default = "default_china_pip_indexes")]
    pub china_urls: Vec<String>,
}

impl Default for PipIndexConfig {
    fn default() -> Self {
        Self {
            official: default_official_pip_index(),
            official_urls: Vec::new(),
            china: default_china_pip_index(),
            china_urls: default_china_pip_indexes(),
        }
    }
}

pub fn load_manifest(source_root: &Path) -> RuntimeResult<RuntimeManifest> {
    let path = env_path("SHINSEKAI_RUNTIME_MANIFEST").unwrap_or_else(|| {
        let root_manifest = source_root.join(MANIFEST_FILE);
        if root_manifest.is_file() {
            root_manifest
        } else {
            source_root
                .join("frontend")
                .join("src-tauri")
                .join(MANIFEST_FILE)
        }
    });
    let text = fs::read_to_string(&path)?;
    Ok(serde_json::from_str(&text)?)
}

pub fn runtime_requirements(
    source_root: &Path,
    manifest: Option<&RuntimeManifest>,
    profile: &str,
) -> RuntimeRequirements {
    let mut requirements = manifest
        .map(|manifest| requirements_from_profile(manifest, profile))
        .unwrap_or_else(default_runtime_requirements);

    if let Some(imports) = imports_from_env() {
        requirements.imports = imports;
    } else if requirements.imports.is_empty() {
        requirements.imports = manifest
            .filter(|manifest| !manifest.required_modules.is_empty())
            .map(|manifest| manifest.required_modules.clone())
            .unwrap_or_else(default_required_imports);
    }

    requirements.requirements_file =
        runtime_requirements_file(source_root, Some(&requirements.requirements_file));
    requirements
}

fn default_runtime_requirements() -> RuntimeRequirements {
    RuntimeRequirements {
        imports: Vec::new(),
        python: Some(DEFAULT_PYTHON_REQUIREMENT.to_string()),
        requirements_file: DEFAULT_REQUIREMENTS_FILE.to_string(),
        bridge_check: true,
    }
}

fn default_required_imports() -> Vec<String> {
    DEFAULT_REQUIRED_IMPORTS
        .iter()
        .map(|module| (*module).to_string())
        .collect()
}

fn imports_from_env() -> Option<Vec<String>> {
    let raw = env::var("SHINSEKAI_RUNTIME_REQUIRED_MODULES").ok()?;
    let modules = raw
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
        .collect::<Vec<_>>();
    if modules.is_empty() {
        None
    } else {
        Some(modules)
    }
}

fn requirements_from_profile(
    manifest: &RuntimeManifest,
    profile_name: &str,
) -> RuntimeRequirements {
    let mut stack = Vec::new();
    let mut seen_names = Vec::new();
    let mut current = Some(profile_name.to_string());
    while let Some(name) = current {
        if seen_names.iter().any(|seen| seen == &name) {
            break;
        }
        let Some(profile) = manifest.profiles.get(&name) else {
            break;
        };
        current = profile.extends.clone();
        seen_names.push(name);
        stack.push(profile.clone());
    }
    stack.reverse();

    let mut result = RuntimeRequirements {
        requirements_file: DEFAULT_REQUIREMENTS_FILE.to_string(),
        bridge_check: true,
        python: None,
        ..RuntimeRequirements::default()
    };
    for profile in stack {
        if !profile.imports.is_empty() {
            result.imports = profile.imports;
        }
        if let Some(requirements) = profile.requirements {
            result.requirements_file = requirements;
        }
        if let Some(python) = profile.python {
            result.python = Some(python);
        }
        if let Some(bridge_check) = profile.bridge_check {
            result.bridge_check = bridge_check;
        }
    }
    result
}

fn runtime_requirements_file(source_root: &Path, manifest_value: Option<&str>) -> String {
    if let Ok(raw) = env::var("SHINSEKAI_RUNTIME_REQUIREMENTS_FILE") {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    if let Some(value) = manifest_value {
        if !value.trim().is_empty() {
            return value.to_string();
        }
    }
    if source_root.join(DEFAULT_REQUIREMENTS_FILE).is_file() {
        DEFAULT_REQUIREMENTS_FILE.to_string()
    } else {
        FALLBACK_REQUIREMENTS_FILE.to_string()
    }
}

pub fn current_arch() -> &'static str {
    #[cfg(target_arch = "x86_64")]
    {
        "x64"
    }
    #[cfg(target_arch = "aarch64")]
    {
        "arm64"
    }
    #[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
    {
        "unknown"
    }
}

pub fn env_path(name: &str) -> Option<PathBuf> {
    env::var_os(name)
        .map(PathBuf::from)
        .map(expand_home)
        .map(|path| path.canonicalize().unwrap_or(path))
}

pub fn expand_home(path: PathBuf) -> PathBuf {
    let raw = path.as_os_str().to_string_lossy();
    if raw == "~" {
        return home_dir().unwrap_or(path);
    }
    if let Some(rest) = raw.strip_prefix("~/") {
        if let Some(home) = home_dir() {
            return home.join(rest);
        }
    }
    path
}

pub fn home_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        env::var_os("USERPROFILE").map(PathBuf::from)
    }
    #[cfg(not(windows))]
    {
        env::var_os("HOME").map(PathBuf::from)
    }
}

#[cfg(test)]
mod tests;
