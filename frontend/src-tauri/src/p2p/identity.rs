//! Persistent Ed25519 `iroh::SecretKey` storage (`p2p_identity.key`).

use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use iroh::{EndpointId, SecretKey};

const IDENTITY_FILENAME: &str = "p2p_identity.key";

pub fn identity_key_path(data_dir: &Path) -> PathBuf {
    data_dir.join(IDENTITY_FILENAME)
}

/// Loads the persistent 32-byte Ed25519 key from `<data_dir>/p2p_identity.key`,
/// or atomically creates a new random key if none exists yet.
pub fn load_or_create_secret_key(data_dir: &Path) -> Result<SecretKey, String> {
    fs::create_dir_all(data_dir)
        .map_err(|err| format!("failed to create p2p data directory: {err}"))?;
    let target = identity_key_path(data_dir);
    if target.exists() {
        let bytes = fs::read(&target)
            .map_err(|err| format!("failed to read {}: {err}", target.display()))?;
        let raw: [u8; 32] = bytes.try_into().map_err(|_| {
            format!(
                "invalid p2p identity key length in {} (expected 32 bytes)",
                target.display()
            )
        })?;
        return Ok(SecretKey::from_bytes(&raw));
    }

    let mut seed = [0u8; 32];
    getrandom::fill(&mut seed)
        .map_err(|err| format!("failed to generate random p2p secret key: {err}"))?;
    let secret = SecretKey::from_bytes(&seed);

    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let temp = data_dir.join(format!(
        "{IDENTITY_FILENAME}.tmp.{}.{}",
        std::process::id(),
        stamp
    ));

    let write_res = (|| -> std::io::Result<()> {
        let mut file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temp)?;
        file.write_all(&seed)?;
        file.sync_all()?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let perms = fs::Permissions::from_mode(0o600);
            fs::set_permissions(&temp, perms)?;
        }
        drop(file);
        crate::atomic_file::commit(&temp, &target)?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&temp);
        // Handle benign race where another thread finished creating first.
        if target.exists() {
            let bytes = fs::read(&target)
                .map_err(|e| format!("failed to read {}: {e}", target.display()))?;
            let raw: [u8; 32] = bytes
                .try_into()
                .map_err(|_| format!("invalid p2p identity key length in {}", target.display()))?;
            return Ok(SecretKey::from_bytes(&raw));
        }
        return Err(format!("failed to persist {}: {err}", target.display()));
    }

    Ok(secret)
}

pub fn load_or_create_endpoint_id(data_dir: &Path) -> Result<EndpointId, String> {
    Ok(load_or_create_secret_key(data_dir)?.public())
}
