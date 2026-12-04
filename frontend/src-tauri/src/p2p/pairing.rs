//! Ephemeral single-use pairing session store (300s default TTL).

use std::{
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};

use super::protocol::{ERR_PAIR_CODE_EXPIRED, ERR_PAIR_CODE_INVALID};

pub const DEFAULT_PAIR_CODE_TTL_SECS: u64 = 300;
const PAIR_CODE_RANDOM_BYTES: usize = 16;

#[derive(Debug, Clone)]
pub struct ActivePairing {
    pub pair_code: String,
    pub expires_at: u64,
}

#[derive(Default)]
pub struct PairingSessionStore {
    active: Mutex<Option<ActivePairing>>,
}

pub fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl PairingSessionStore {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn create(&self, ttl_secs: u64) -> Result<ActivePairing, String> {
        self.create_at(now_unix_secs(), ttl_secs)
    }

    pub fn create_at(&self, now_secs: u64, ttl_secs: u64) -> Result<ActivePairing, String> {
        let mut random = [0u8; PAIR_CODE_RANDOM_BYTES];
        getrandom::fill(&mut random)
            .map_err(|err| format!("failed to generate random pair code: {err}"))?;
        let pair_code = URL_SAFE_NO_PAD.encode(random);
        let ttl = ttl_secs.clamp(30, 3600);
        let session = ActivePairing {
            pair_code,
            expires_at: now_secs.saturating_add(ttl),
        };
        let mut guard = self
            .active
            .lock()
            .map_err(|_| "pairing store lock poisoned".to_string())?;
        *guard = Some(session.clone());
        Ok(session)
    }

    pub fn consume(&self, candidate_code: &str) -> Result<(), &'static str> {
        self.consume_at(candidate_code, now_unix_secs())
    }

    pub fn consume_at(&self, candidate_code: &str, now_secs: u64) -> Result<(), &'static str> {
        let trimmed = candidate_code.trim();
        if trimmed.is_empty() {
            return Err(ERR_PAIR_CODE_INVALID);
        }
        let mut guard = self.active.lock().map_err(|_| ERR_PAIR_CODE_INVALID)?;
        let Some(current) = guard.as_ref() else {
            return Err(ERR_PAIR_CODE_INVALID);
        };
        if !constant_time_eq(trimmed.as_bytes(), current.pair_code.as_bytes()) {
            return Err(ERR_PAIR_CODE_INVALID);
        }
        if now_secs > current.expires_at {
            *guard = None;
            return Err(ERR_PAIR_CODE_EXPIRED);
        }
        // Single-use: clear immediately upon successful consumption.
        *guard = None;
        Ok(())
    }

    #[allow(dead_code)]
    pub fn current_unexpired(&self) -> Option<ActivePairing> {
        let now = now_unix_secs();
        let guard = self.active.lock().ok()?;
        guard.as_ref().filter(|s| now <= s.expires_at).cloned()
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}
