use std::time::{Duration, Instant};

use super::manifest::RuntimeManifest;

const OFFICIAL_PROBE_URL: &str = "https://www.python.org/";
const CHINA_PROBE_URL: &str = "https://mirrors.tuna.tsinghua.edu.cn/";
const OFFICIAL_PIP_INDEX_URL: &str = "https://pypi.org/simple/";
const CHINA_PIP_INDEX_URL: &str = "https://pypi.tuna.tsinghua.edu.cn/simple/";
pub(super) const CHINA_PIP_INDEX_URLS: &[&str] = &[
    "https://pypi.tuna.tsinghua.edu.cn/simple/",
    "https://mirrors.ustc.edu.cn/pypi/simple/",
    "https://mirrors.hit.edu.cn/pypi/web/simple/",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum NetworkRegion {
    China,
    Official,
}

#[derive(Clone, Copy, Debug, Default)]
struct ProbeStats {
    successes: usize,
    best_latency: Option<Duration>,
}

pub fn pip_index_urls_for_source(manifest: &RuntimeManifest, source: Option<&str>) -> Vec<String> {
    let pip_configured = std::env::var_os("PIP_INDEX_URL").is_some()
        || std::env::var_os("PIP_CONFIG_FILE").is_some();
    let custom_index = std::env::var("SHINSEKAI_PIP_INDEX_URL").ok();
    let custom_indexes = std::env::var("SHINSEKAI_PIP_INDEX_URLS").ok();
    let runtime_source = std::env::var("SHINSEKAI_RUNTIME_SOURCE").ok();
    let mirror_region = std::env::var("SHINSEKAI_MIRROR_REGION").ok();
    pip_index_urls_for_source_values(
        manifest,
        source,
        pip_configured,
        custom_index.as_deref(),
        custom_indexes.as_deref(),
        runtime_source.as_deref(),
        mirror_region.as_deref(),
    )
}

pub(super) fn pip_index_urls_for_source_values(
    manifest: &RuntimeManifest,
    source: Option<&str>,
    pip_configured: bool,
    custom_index: Option<&str>,
    custom_indexes: Option<&str>,
    runtime_source: Option<&str>,
    mirror_region: Option<&str>,
) -> Vec<String> {
    if pip_configured {
        return Vec::new();
    }
    let custom_urls = configured_pip_indexes(custom_index, custom_indexes);
    if !custom_urls.is_empty() {
        return custom_urls;
    }

    match normalized_source(source).as_deref() {
        Some("china") => return china_pip_indexes(manifest),
        Some("official") => return official_pip_indexes(manifest),
        Some(source) if source == "auto" || source.is_empty() => {}
        Some(_) => {}
        None => {}
    }
    if let Some(env_source) = runtime_source {
        match normalized_source(Some(env_source)).as_deref() {
            Some("china") => return china_pip_indexes(manifest),
            Some("official") => return official_pip_indexes(manifest),
            _ => {}
        }
    }
    match normalized_mirror_region(mirror_region).as_deref() {
        Some("china") => {
            return ordered_pip_indexes(
                &china_pip_indexes(manifest),
                &official_pip_indexes(manifest),
            )
        }
        Some("global") => return official_pip_indexes(manifest),
        _ => {}
    }

    let official = official_pip_indexes(manifest);
    let china = china_pip_indexes(manifest);
    match (official.is_empty(), china.is_empty()) {
        (false, true) => official,
        (true, false) => china,
        (true, true) => Vec::new(),
        (false, false) => match detect_network_region(manifest) {
            NetworkRegion::China => ordered_pip_indexes(&china, &official),
            NetworkRegion::Official => ordered_pip_indexes(&official, &china),
        },
    }
}

fn normalized_source(source: Option<&str>) -> Option<String> {
    source.map(|value| value.trim().to_ascii_lowercase())
}

fn normalized_mirror_region(region: Option<&str>) -> Option<&'static str> {
    match region
        .map(str::trim)
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("china" | "cn" | "mainland" | "mainland_china") => Some("china"),
        Some("global" | "intl" | "international" | "overseas" | "us") => Some("global"),
        _ => None,
    }
}

fn official_pip_indexes(manifest: &RuntimeManifest) -> Vec<String> {
    source_pip_indexes(
        manifest.pip_indexes.official.as_deref(),
        &manifest.pip_indexes.official_urls,
    )
}

fn china_pip_indexes(manifest: &RuntimeManifest) -> Vec<String> {
    source_pip_indexes(
        manifest.pip_indexes.china.as_deref(),
        &manifest.pip_indexes.china_urls,
    )
}

fn source_pip_indexes(single_index: Option<&str>, index_urls: &[String]) -> Vec<String> {
    let mut urls = Vec::new();
    push_pip_index(&mut urls, single_index);
    for url in index_urls {
        push_pip_index(&mut urls, Some(url));
    }
    urls
}

fn configured_pip_indexes(single_index: Option<&str>, index_urls: Option<&str>) -> Vec<String> {
    let mut urls = Vec::new();
    push_pip_index(&mut urls, single_index);
    if let Some(raw) = index_urls {
        for line in raw.lines() {
            for url in line.split(',') {
                push_pip_index(&mut urls, Some(url));
            }
        }
    }
    urls
}

fn ordered_pip_indexes(primary: &[String], fallback: &[String]) -> Vec<String> {
    let mut urls = Vec::new();
    for url in primary {
        push_pip_index(&mut urls, Some(url));
    }
    for url in fallback {
        push_pip_index(&mut urls, Some(url));
    }
    urls
}

fn push_pip_index(urls: &mut Vec<String>, url: Option<&str>) {
    let Some(url) = url.map(str::trim).filter(|value| !value.is_empty()) else {
        return;
    };
    if !urls.iter().any(|existing| existing == url) {
        urls.push(url.to_string());
    }
}

pub(super) fn default_official_pip_index() -> Option<String> {
    Some(OFFICIAL_PIP_INDEX_URL.to_string())
}

pub(super) fn default_china_pip_index() -> Option<String> {
    Some(CHINA_PIP_INDEX_URL.to_string())
}

pub(super) fn default_china_pip_indexes() -> Vec<String> {
    CHINA_PIP_INDEX_URLS
        .iter()
        .map(|url| (*url).to_string())
        .collect()
}

fn detect_network_region(manifest: &RuntimeManifest) -> NetworkRegion {
    let china_probes = if manifest.probes.china.is_empty() {
        vec![CHINA_PROBE_URL.to_string()]
    } else {
        manifest.probes.china.clone()
    };
    let official_probes = if manifest.probes.official.is_empty() {
        vec![OFFICIAL_PROBE_URL.to_string()]
    } else {
        manifest.probes.official.clone()
    };

    let china_stats = probe_urls(&china_probes);
    let official_stats = probe_urls(&official_probes);
    if china_stats.successes > 0 && official_stats.successes == 0 {
        return NetworkRegion::China;
    }
    if china_stats.successes > official_stats.successes {
        return NetworkRegion::China;
    }
    if china_stats.successes == official_stats.successes {
        if let (Some(china_latency), Some(official_latency)) =
            (china_stats.best_latency, official_stats.best_latency)
        {
            if china_latency < official_latency {
                return NetworkRegion::China;
            }
        }
    }
    NetworkRegion::Official
}

fn probe_urls(urls: &[String]) -> ProbeStats {
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(3))
        .build();
    let Ok(client) = client else {
        return ProbeStats::default();
    };
    let mut stats = ProbeStats::default();
    for url in urls {
        let started = Instant::now();
        let ok = client
            .head(url.as_str())
            .send()
            .or_else(|_| client.get(url.as_str()).send())
            .map(|response| response.status().is_success() || response.status().is_redirection())
            .unwrap_or(false);
        if ok {
            let latency = started.elapsed();
            stats.successes += 1;
            stats.best_latency = Some(
                stats
                    .best_latency
                    .map(|current| current.min(latency))
                    .unwrap_or(latency),
            );
        }
    }
    stats
}
