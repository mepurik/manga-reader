use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::{Read, Write},
    os::windows::process::CommandExt,
    process::{self, Command},
    sync::{Mutex, OnceLock},
    time::Duration,
};

const REPOSITORY: &str = "https://github.com/mepurik/manga-reader";
const LATEST: &str = "https://api.github.com/repos/mepurik/manga-reader/releases/latest";
const ASSET: &str = "manga-reader-rust.exe";
const MAX_EXE_BYTES: u64 = 128 * 1024 * 1024;
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    name: String,
    size: u64,
    digest: Option<String>,
}

#[derive(Serialize)]
pub struct Update {
    pub version: String,
    #[serde(skip)]
    tag: String,
    #[serde(skip)]
    size: u64,
    #[serde(skip)]
    sha256: String,
}

fn version_parts(value: &str) -> Option<[u32; 3]> {
    let mut parts = value.split('.');
    let numbers = [
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
    ];
    if parts.next().is_some() || value != format!("{}.{}.{}", numbers[0], numbers[1], numbers[2]) {
        return None;
    }
    Some(numbers)
}

fn agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(8))
            .timeout(Duration::from_secs(120))
            .redirects(3)
            .build()
    })
}

pub fn check() -> Result<Option<Update>> {
    let response = agent()
        .get(LATEST)
        .set("User-Agent", "MangaReader")
        .set("Accept", "application/vnd.github+json")
        .set("X-GitHub-Api-Version", "2022-11-28")
        .call()?;
    let mut json = Vec::new();
    response
        .into_reader()
        .take(1024 * 1024 + 1)
        .read_to_end(&mut json)?;
    if json.len() > 1024 * 1024 {
        return Err("GitHub release metadata is too large".into());
    }
    let release: Release = serde_json::from_slice(&json)?;
    let version = release
        .tag_name
        .strip_prefix('v')
        .ok_or("Unsupported release tag")?;
    let latest = version_parts(version).ok_or("Unsupported release version")?;
    if latest <= version_parts(VERSION).ok_or("Unsupported application version")? {
        return Ok(None);
    }
    let asset = release
        .assets
        .iter()
        .find(|asset| asset.name == ASSET)
        .ok_or("Windows EXE missing from release")?;
    let digest = asset
        .digest
        .as_deref()
        .and_then(|value| value.strip_prefix("sha256:"))
        .filter(|value| value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit()))
        .ok_or("GitHub did not provide a valid SHA-256 digest")?;
    if !(64..=MAX_EXE_BYTES).contains(&asset.size) {
        return Err("Unexpected EXE size".into());
    }
    Ok(Some(Update {
        version: version.into(),
        tag: release.tag_name,
        size: asset.size,
        sha256: digest.to_ascii_lowercase(),
    }))
}

pub fn stage_and_launch(expected_version: &str) -> Result<()> {
    static INSTALL: Mutex<bool> = Mutex::new(false);
    let mut launched = INSTALL
        .try_lock()
        .map_err(|_| "Update already in progress")?;
    if *launched {
        return Err("Update already in progress".into());
    }
    let update = check()?.ok_or("No newer release is available")?;
    if update.version != expected_version {
        return Err("The latest release changed. Check for updates again.".into());
    }
    let exe = env::current_exe()?;
    let directory = exe.parent().ok_or("Application directory not found")?;
    // Keep both files on the same volume so Windows can replace the EXE atomically.
    let mut staged = tempfile::Builder::new()
        .prefix(".mangareader-update-")
        .suffix(".exe")
        .tempfile_in(directory)?;
    let url = format!("{REPOSITORY}/releases/download/{}/{ASSET}", update.tag);
    let response = agent().get(&url).set("User-Agent", "MangaReader").call()?;
    let final_url = url::Url::parse(response.get_url())?;
    if final_url.scheme() != "https"
        || !matches!(
            final_url.host_str(),
            Some(
                "github.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
            )
        )
    {
        return Err("Unexpected GitHub release download host".into());
    }
    let mut body = response.into_reader().take(update.size + 1);
    let mut header = [0; 2];
    body.read_exact(&mut header)?;
    if &header != b"MZ" {
        return Err("Downloaded asset is not a Windows EXE".into());
    }
    let mut sha = Sha256::new();
    sha.update(header);
    staged.write_all(&header)?;
    let mut buffer = [0; 64 * 1024];
    let mut total = 2;
    loop {
        let count = body.read(&mut buffer)?;
        if count == 0 {
            break;
        }
        sha.update(&buffer[..count]);
        staged.write_all(&buffer[..count])?;
        total += count as u64;
    }
    if total != update.size || format!("{:x}", sha.finalize()) != update.sha256 {
        return Err("Downloaded EXE failed SHA-256 verification".into());
    }
    staged.as_file().sync_all()?;
    let system = env::var_os("SystemRoot").ok_or("Windows system directory not found")?;
    let powershell =
        std::path::PathBuf::from(system).join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let staged = staged
        .into_temp_path()
        .keep()
        .map_err(|error| error.error)?;
    let child = Command::new(powershell)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            include_str!("install_update.ps1"),
        ])
        .env("MANGAREADER_UPDATE_EXE", exe)
        .env("MANGAREADER_UPDATE_STAGED", staged.as_os_str())
        .env("MANGAREADER_UPDATE_PID", process::id().to_string())
        .creation_flags(0x08000000)
        .spawn();
    if let Err(error) = child {
        let _ = fs::remove_file(staged);
        return Err(error.into());
    }
    *launched = true;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::version_parts;

    #[test]
    fn compares_stable_versions_numerically_and_rejects_noncanonical_tags() {
        assert!(version_parts("1.10.0") > version_parts("1.9.9"));
        for value in ["1.2", "1.02.3", "1.2.3-beta", "1.2.3.4", "1.2.+3"] {
            assert_eq!(version_parts(value), None);
        }
    }
}
