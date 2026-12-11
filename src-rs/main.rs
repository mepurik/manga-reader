#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rust_embed::Embed;
use http::{header, Response, StatusCode};
use image::{
    codecs::png::PngEncoder,
    imageops::{self, FilterType},
    ColorType, ImageBuffer, ImageEncoder, RgbImage,
};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    borrow::Cow,
    collections::HashMap,
    env,
    fs,
    io::{BufWriter, Cursor, Read, Write},
    net::{SocketAddr, ToSocketAddrs},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::Command,
    sync::{Mutex, OnceLock, RwLock},
    time::{Duration, SystemTime},
};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoop, EventLoopBuilder},
    window::{Icon, Theme, WindowBuilder},
};
use url::Url;
use wry::{RequestAsyncResponder, WebViewBuilder};
use zip::{write::FileOptions, CompressionMethod, ZipWriter};
mod offline;
mod app_update;

const CREATE_NO_WINDOW: u32 = 0x08000000;
const CHROME_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const MANGADEX_UA: &str = "MangaReader/1.0 (https://mangadex.org)";
const APP_ORIGIN: &str = "http://app.localhost";
const MAX_IMAGE_BYTES: u64 = 35 * 1024 * 1024;
static DOWNLOAD_PUBLISH: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy)]
struct CacheConfig {
    limit_mb: u64,
    ttl_days: u64,
}

static CACHE_CONFIG: OnceLock<RwLock<CacheConfig>> = OnceLock::new();

fn cache_config() -> &'static RwLock<CacheConfig> {
    CACHE_CONFIG.get_or_init(|| {
        RwLock::new(CacheConfig {
            limit_mb: 2048,
            ttl_days: 7,
        })
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CacheConfigPayload {
    limit_mb: u64,
    ttl_days: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PrepareChapterPayload {
    pages: Vec<DownloadPageItem>,
    upscale: String,
}

enum AppEvent {
    RestartForUpdate,
    OpenSourceReader(String, String),
    OpenAccount(String),
    ReadAccountPage(String),
    ReadAccountCookies(String),
    AccountPageResult(String),
}

fn account_site(source: &str) -> Option<&'static str> {
    match source {
        "mangalib" => Some("https://mangalib.me/"),
        "remanga" => Some("https://remanga.org/"),
        "mangadex" => Some("https://mangadex.org/"),
        "inkstory" => Some("https://inkstory.net/"),
        "telemanga" => Some("https://telemanga.me/"),
        "comx" => Some("https://com-x.life/"),
        "readmanga" => Some("https://1.readmanga.club/"),
        "slashlib" => Some("https://v2.slashlib.me/"),
        "hentailib" => Some("https://hentailib.me/"),
        "manhwatop" => Some("https://manhwatop.com/"),
        "mangaclash" => Some("https://toonclash.com/"),
        "toonily" => Some("https://toonily.com/"),
        "allhen" => Some("https://20.allhen.online/"),
        _ => None,
    }
}

fn source_reader_url(source: &str, value: &str) -> Option<Url> {
    let origin = if source == "mangabuff" {
        "https://mangabuff.ru/"
    } else if source == "mangastreak" {
        "https://mangastreak.com/"
    } else {
        account_site(source)?
    };
    let expected = http_url(origin)?;
    let url = http_url(value)?;
    (url.scheme() == "https" && url.origin() == expected.origin()).then_some(url)
}

fn publish_account_cookies(source: &str, account: &wry::WebView, app: &wry::WebView) {
    let Some(url) = account_site(source) else { return };
    let Ok(jar) = account.cookies_for_url(url) else { return };
    let header = jar.iter().map(|cookie| format!("{}={}", cookie.name(), cookie.value()))
        .collect::<Vec<_>>().join("; ");
    let payload = serde_json::json!({ "sourceId": source, "cookies": header });
    let script = format!("window.dispatchEvent(new CustomEvent('account-page-result', {{detail: {payload}}}));");
    let _ = app.evaluate_script(&script);
}

#[cfg(test)]
mod reader_window_tests {
    use super::source_reader_url;

    #[test]
    fn only_a_registered_https_origin_can_open_a_reader() {
        assert!(source_reader_url("comx", "https://com-x.life/reader/73/22").is_some());
        assert!(source_reader_url("mangabuff", "https://mangabuff.ru/manga/ecuba-i/1/1").is_some());
        for url in [
            "http://com-x.life/",
            "https://com-x.life:444/",
            "https://com-x.life.evil.test/",
            "https://evil.test/",
            "https://user@com-x.life/",
            "file:///C:/test",
        ] {
            assert!(source_reader_url("comx", url).is_none());
        }
        assert!(source_reader_url("unregistered", "https://com-x.life/").is_none());
    }
}

fn account_page_script(source: &str) -> String {
    let source_json = serde_json::to_string(source).unwrap_or_default();
    format!(r#"(() => {{
      const sourceId = {source_json};
      const paths = {{
        mangalib: /^\/(?:ru\/)?manga\/([^/?#]+)/,
        slashlib: /^\/(?:ru\/)?manga\/([^/?#]+)/
        ,hentailib: /^\/(?:ru\/)?manga\/([^/?#]+)/,
        remanga: /^\/(?:manga|titles)\/([^/?#]+)/,
        mangadex: /^\/title\/([0-9a-f-]{{36}})/i,
        inkstory: /^\/content\/([^/?#]+)/,
        telemanga: /^\/manga\/([^/?#]+)/,
        comx: /^\/(\d+-.+\.html)$/,
        readmanga: /^\/([^/?#]+__A[0-9a-f]+)/i,
        manhwatop: /^\/manga\/([^/?#]+)/,
        mangaclash: /^\/manga\/([^/?#]+)/,
        toonily: /^\/manga\/([^/?#]+)/
      }};
      const pattern = paths[sourceId];
      const items = [];
      const progress = [];
      const seen = new Set();
      for (const a of document.querySelectorAll('a[href]')) {{
        const u = new URL(a.href, location.href);
        if (u.host !== location.host) continue;
        const match = u.pathname.match(pattern);
        if (match && (sourceId === 'mangalib' || sourceId === 'remanga')) {{
          const marked = a.closest('[data-read="true"], [data-is-read="true"], [data-read-status="read"]');
          if (marked && sourceId === 'mangalib' && u.pathname.includes('/read/')) {{
            const number = u.searchParams.get('number');
            const volume = u.searchParams.get('volume');
            if (number && volume && /^\d+(?:\.\d+)?$/.test(number) && /^\d+(?:\.\d+)?$/.test(volume)) {{
              progress.push({{ id: match[1], volume, number }});
            }}
          }}
        }}
        if (!match || seen.has(match[1])) continue;
        const img = a.querySelector('img');
        if (!img) continue;
        const title = (img?.alt || a.textContent || '').replace(/^Обложка\s+/i, '').trim();
        if (!title || title.length > 180) continue;
        seen.add(match[1]);
        items.push({{ id: match[1], sourceId, title, cover: img?.currentSrc || img?.src || '' }});
      }}
      if (sourceId === 'remanga') {{
        for (const a of document.querySelectorAll('a[href]')) {{
          if (!a.closest('[data-read="true"], [data-is-read="true"], [data-read-status="read"]')) continue;
          const url = new URL(a.href, location.href);
          const chapterId = url.pathname.match(/^\/chapter\/(\d+)\/?$/)?.[1];
          const id = a.closest('[data-manga-slug]')?.getAttribute('data-manga-slug');
          if (url.origin === location.origin && chapterId && id) progress.push({{ id, chapterId }});
        }}
      }}
      return {{ sourceId, page: location.href, items, progress }};
    }})()"#)
}

#[derive(Deserialize, Default)]
struct ProxyOpts {
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
}

#[derive(Deserialize)]
struct ProxyPayload {
    url: String,
    opts: Option<ProxyOpts>,
}

#[derive(Deserialize)]
struct DownloadPageItem {
    url: String,
    referer: Option<String>,
    cookie: Option<String>,
}

#[derive(Deserialize)]
struct DownloadChapterPayload {
    manga_title: String,
    chapter_title: String,
    pages: Vec<DownloadPageItem>,
    upscale: Option<String>,
}

#[derive(Serialize)]
struct DownloadChapterResponse {
    ok: bool,
    dir: String,
    cbz: String,
    count: usize,
    error: Option<String>,
}

#[derive(Deserialize)]
struct OpenFolderPayload {
    path: String,
}

fn render_window_icon(_size: u32) -> Option<Icon> {
    let png_bytes = include_bytes!("../icons/11_Cutout_Ribbon_M_Violet.png");
    let img = image::load_from_memory(png_bytes).ok()?.into_rgba8();
    let (w, h) = img.dimensions();
    Icon::from_rgba(img.into_raw(), w, h).ok()
}

fn ipv4_resolver(netloc: &str) -> std::io::Result<Vec<SocketAddr>> {
    let addrs: Vec<SocketAddr> = netloc.to_socket_addrs()?.collect();
    let mut v4: Vec<SocketAddr> = addrs.iter().copied().filter(|a| a.is_ipv4()).collect();
    let v6: Vec<SocketAddr> = addrs.into_iter().filter(|a| a.is_ipv6()).collect();
    v4.extend(v6);
    Ok(v4)
}

fn http_agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout_read(Duration::from_secs(25))
            .timeout_write(Duration::from_secs(15))
            .resolver(ipv4_resolver)
            .build()
    })
}

fn detect_physical_lan_ip() -> Option<String> {
    static LAN_IP: OnceLock<Option<String>> = OnceLock::new();
    LAN_IP
        .get_or_init(|| {
            let out = Command::new("ipconfig")
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .ok()?;
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                if let Some(pos) = line.find("192.168.") {
                    let ip: String = line[pos..]
                        .chars()
                        .take_while(|c| c.is_ascii_digit() || *c == '.')
                        .collect();
                    if !ip.starts_with("192.168.56.") && ip.split('.').count() == 4 {
                        return Some(ip);
                    }
                }
            }
            None
        })
        .clone()
}

fn curl_fetch(
    target_url: &str,
    method: &str,
    headers: &[(String, String)],
    body: Option<&str>,
    use_lan_interface: bool,
) -> Option<(u16, Vec<u8>)> {
    let mut cmd = Command::new("curl.exe");
    cmd.creation_flags(CREATE_NO_WINDOW);
    // Note `-g` (--globoff) so URLs with `[]` brackets (e.g. site_id[]=1, order[relevance]=desc) work!
    cmd.args(["-q", "-g", "-s", "-S", "-L", "--compressed", "--max-time", "20", "--max-filesize"]);
    cmd.arg(MAX_IMAGE_BYTES.to_string());
    cmd.args(["--proto", "=http,https", "--proto-redir", "=http,https", "-X", method]);

    if use_lan_interface {
        if let Some(ip) = detect_physical_lan_ip() {
            cmd.args(["--interface", &ip]);
        }
    }

    for (k, v) in headers {
        cmd.args(["-H", &format!("{k}: {v}")]);
    }
    if let Some(b) = body {
        cmd.args(["--data-raw", b]);
    }

    cmd.args(["-w", "\n__HTTP_STATUS__:%{http_code}", "--", target_url]);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let raw = out.stdout;
    let marker = b"\n__HTTP_STATUS__:";
    if let Some(pos) = raw.windows(marker.len()).rposition(|w| w == marker) {
        let status_str = String::from_utf8_lossy(&raw[pos + marker.len()..]);
        let code: u16 = status_str.trim().parse().unwrap_or(502);
        let body_bytes = raw[..pos].to_vec();
        if code > 0 {
            return Some((code, body_bytes));
        }
    }
    None
}

fn cache_dir() -> &'static PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let base = env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(env::temp_dir);
        let dir = base.join("manga-reader-rust").join("img-cache");
        let _ = fs::create_dir_all(&dir);
        dir
    })
}

fn cache_entries() -> Vec<(PathBuf, u64, SystemTime)> {
    let dir = cache_dir();
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(dir) {
        for entry in rd.flatten() {
            let path = entry.path();
            if !matches!(path.extension().and_then(|ext| ext.to_str()), Some("raw" | "png")) {
                continue;
            }
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    out.push((path, meta.len(), meta.modified().unwrap_or(SystemTime::UNIX_EPOCH)));
                }
            }
        }
    }
    out
}

fn cache_stats() -> (u64, usize) {
    let entries = cache_entries();
    (entries.iter().map(|e| e.1).sum(), entries.len())
}

fn cache_cleanup(limit_mb: u64, ttl_days: u64) -> (u64, usize) {
    let now = SystemTime::now();
    let mut entries = cache_entries();
    let mut freed = 0u64;
    let mut removed = 0usize;

    if ttl_days > 0 {
        let max_age = Duration::from_secs(ttl_days.saturating_mul(86_400));
        entries.retain(|(path, len, modified)| {
            let expired = now
                .duration_since(*modified)
                .map(|age| age > max_age)
                .unwrap_or(false);
            if expired && fs::remove_file(path).is_ok() {
                freed += len;
                removed += 1;
                false
            } else {
                true
            }
        });
    }

    let limit = limit_mb.saturating_mul(1024 * 1024);
    let mut total: u64 = entries.iter().map(|e| e.1).sum();
    if total > limit {
        entries.sort_by_key(|e| e.2);
        for (path, len, _) in entries {
            if total <= limit {
                break;
            }
            if fs::remove_file(&path).is_ok() {
                total = total.saturating_sub(len);
                freed += len;
                removed += 1;
            }
        }
    }
    (freed, removed)
}

fn downloads_dir() -> PathBuf {
    let base = env::var_os("USERPROFILE")
        .map(|p| PathBuf::from(p).join("Downloads"))
        .unwrap_or_else(env::temp_dir);
    let dir = base.join("MangaReader");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn sanitize_filename(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let shortened: String = cleaned.trim_matches([' ', '.']).chars().take(90).collect();
    let trimmed = shortened.trim_end_matches([' ', '.']);
    let stem = trimmed.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|suffix| matches!(suffix, "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"))
        });
    if trimmed.is_empty() {
        "Manga".to_string()
    } else if reserved {
        format!("_{trimmed}")
    } else {
        trimmed.to_string()
    }
}


// Embedded UI assets — compiled into the binary at build time
#[derive(Embed)]
#[folder = "dist/"]
struct Asset;

fn hash_key(s: &str) -> String {
    let mut h = Sha256::new();
    h.update(s.as_bytes());
    format!("{:x}", h.finalize())
}

fn asset_mime(path_or_url: &str) -> &'static str {
    let lower = path_or_url.to_ascii_lowercase();
    if lower.ends_with(".html") {
        "text/html; charset=utf-8"
    } else if lower.ends_with(".js") || lower.ends_with(".mjs") {
        "application/javascript; charset=utf-8"
    } else if lower.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".json") {
        "application/json; charset=utf-8"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else {
        "image/jpeg"
    }
}

fn image_type(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    use image::ImageFormat;
    match image::guess_format(bytes).ok()? {
        ImageFormat::Jpeg => Some(("image/jpeg", "jpg")),
        ImageFormat::Png => Some(("image/png", "png")),
        ImageFormat::WebP => Some(("image/webp", "webp")),
        ImageFormat::Gif => Some(("image/gif", "gif")),
        ImageFormat::Avif => Some(("image/avif", "avif")),
        ImageFormat::Bmp => Some(("image/bmp", "bmp")),
        ImageFormat::Ico => Some(("image/x-icon", "ico")),
        _ => None,
    }
}

fn http_url(value: &str) -> Option<Url> {
    Url::parse(value).ok().filter(|url| {
        matches!(url.scheme(), "http" | "https")
            && url.has_host()
            && url.username().is_empty()
            && url.password().is_none()
    })
}

fn is_app_url(value: &str) -> bool {
    http_url(value).is_some_and(|url| url.origin().ascii_serialization() == APP_ORIGIN)
}

fn is_account_url(source: &str, value: &str) -> bool {
    let expected = account_site(source).and_then(http_url);
    match (expected, http_url(value)) {
        (Some(expected), Some(url)) => expected.origin() == url.origin(),
        _ => false,
    }
}

fn fetch_bytes(target_url: &str, referer: Option<&str>, cookie: Option<&str>) -> Result<Vec<u8>, String> {
    if http_url(target_url).is_none() {
        return Err("Invalid image URL".to_string());
    }
    let is_md = target_url.contains("mangadex.org") || target_url.contains("mangadex.network");
    let ua = if is_md { MANGADEX_UA } else { CHROME_UA };
    let mut req = http_agent()
        .get(target_url)
        .set("User-Agent", ua)
        .set("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
        .set("Accept-Language", "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7");

    let mut hdrs = vec![
        ("User-Agent".to_string(), ua.to_string()),
        (
            "Accept".to_string(),
            "image/avif,image/webp,image/apng,image/*,*/*;q=0.8".to_string(),
        ),
    ];

    // Some hosts (e.g. AllHentai) require the logged-in session for image URLs.
    let cookie = cookie.filter(|s| !s.is_empty());
    if let Some(c) = cookie {
        req = req.set("Cookie", c);
    }

    if !is_md {
        if let Some(r) = referer.filter(|s| !s.is_empty()) {
            req = req.set("Referer", r);
            hdrs.push(("Referer".to_string(), r.to_string()));
        }
    }

    match req.call() {
        Ok(resp) => {
            let status = resp.status();
            let mut buf = Vec::with_capacity(256 * 1024);
            resp.into_reader()
                .take(MAX_IMAGE_BYTES + 1)
                .read_to_end(&mut buf)
                .map_err(|e| e.to_string())?;
            if !((200..300).contains(&status) && buf.len() as u64 <= MAX_IMAGE_BYTES && image_type(&buf).is_some()) {
                return Err("Invalid or oversized image".to_string());
            }
            Ok(buf)
        }
        Err(_) => {
            if cookie.is_some() {
                return Err("Authenticated image fetch failed".to_string());
            }
            let is_ru = target_url.contains("remanga") || target_url.contains("re-manga");
            if let Some((code, b)) = curl_fetch(target_url, "GET", &hdrs, None, is_ru) {
                if (200..300).contains(&code) && b.len() as u64 <= MAX_IMAGE_BYTES && image_type(&b).is_some() {
                    return Ok(b);
                }
            }
            if is_ru {
                if let Some((code, b)) = curl_fetch(target_url, "GET", &hdrs, None, false) {
                    if (200..300).contains(&code) && b.len() as u64 <= MAX_IMAGE_BYTES && image_type(&b).is_some() {
                        return Ok(b);
                    }
                }
            }
            Err("Image fetch failed".to_string())
        }
    }
}

fn luma_at(src: &[u8], idx: usize) -> f32 {
    src[idx] as f32 * 0.299 + src[idx + 1] as f32 * 0.587 + src[idx + 2] as f32 * 0.114
}

/// Edge-preserving 5x5 bilateral filter applied to a manga page.
fn manga_denoise(img: &RgbImage) -> RgbImage {
    let (w, h) = (img.width() as usize, img.height() as usize);
    if w < 8 || h < 8 {
        return img.clone();
    }
    let src = img.as_raw();
    let mut dst = vec![0u8; src.len()];
    const R: isize = 2;
    let range_sigma = 26.0f32;
    let mut spatial = [[0.0f32; 5]; 5];
    for dy in -R..=R {
        for dx in -R..=R {
            let d2 = (dx * dx + dy * dy) as f32;
            spatial[(dy + R) as usize][(dx + R) as usize] = (-d2 / 2.0).exp();
        }
    }

    dst.par_chunks_mut(w * 3).enumerate().for_each(|(y, out_row)| {
        for x in 0..w {
            let idx = (y * w + x) * 3;
            let center = luma_at(src, idx);
            let (mut sr, mut sg, mut sb, mut wsum) = (0.0f32, 0.0f32, 0.0f32, 0.0f32);
            for dy in -R..=R {
                let ny = y as isize + dy;
                if ny < 0 || ny >= h as isize {
                    continue;
                }
                for dx in -R..=R {
                    let nx = x as isize + dx;
                    if nx < 0 || nx >= w as isize {
                        continue;
                    }
                    let nidx = (ny as usize * w + nx as usize) * 3;
                    let dl = luma_at(src, nidx) - center;
                    let range_w = (-(dl * dl) / (2.0 * range_sigma * range_sigma)).exp();
                    let weight = spatial[(dy + R) as usize][(dx + R) as usize] * range_w;
                    sr += src[nidx] as f32 * weight;
                    sg += src[nidx + 1] as f32 * weight;
                    sb += src[nidx + 2] as f32 * weight;
                    wsum += weight;
                }
            }
            if wsum > 0.0 {
                out_row[x * 3] = (sr / wsum).round().clamp(0.0, 255.0) as u8;
                out_row[x * 3 + 1] = (sg / wsum).round().clamp(0.0, 255.0) as u8;
                out_row[x * 3 + 2] = (sb / wsum).round().clamp(0.0, 255.0) as u8;
            } else {
                out_row[x * 3..x * 3 + 3].copy_from_slice(&src[idx..idx + 3]);
            }
        }
    });
    ImageBuffer::from_raw(w as u32, h as u32, dst).unwrap_or_else(|| img.clone())
}

fn box_blur_luma(luma: &[f32], w: usize, h: usize, radius: usize) -> Vec<f32> {
    let mut horizontal = vec![0.0f32; w * h];
    for y in 0..h {
        let mut sum = 0.0f32;
        for x in 0..=(radius.min(w - 1)) {
            sum += luma[y * w + x];
        }
        let mut count = radius.min(w - 1) + 1;
        for x in 0..w {
            horizontal[y * w + x] = sum / count as f32;
            let add = x + radius + 1;
            let remove = x as isize - radius as isize;
            if add < w {
                sum += luma[y * w + add];
                count += 1;
            }
            if remove >= 0 {
                sum -= luma[y * w + remove as usize];
                count -= 1;
            }
        }
    }
    let mut out = vec![0.0f32; w * h];
    for x in 0..w {
        let mut sum = 0.0f32;
        for y in 0..=(radius.min(h - 1)) {
            sum += horizontal[y * w + x];
        }
        let mut count = radius.min(h - 1) + 1;
        for y in 0..h {
            out[y * w + x] = sum / count as f32;
            let add = y + radius + 1;
            let remove = y as isize - radius as isize;
            if add < h {
                sum += horizontal[add * w + x];
                count += 1;
            }
            if remove >= 0 {
                sum -= horizontal[remove as usize * w + x];
                count -= 1;
            }
        }
    }
    out
}

/// Flatten gray paper toward white without touching dark ink strokes.
fn normalize_paper(img: &RgbImage) -> RgbImage {
    let (w, h) = (img.width() as usize, img.height() as usize);
    if w < 8 || h < 8 {
        return img.clone();
    }
    let src = img.as_raw();
    let luma: Vec<f32> = (0..w * h).map(|i| luma_at(src, i * 3)).collect();
    let bg = box_blur_luma(&luma, w, h, 18);
    let mut values: Vec<u8> = bg.iter().map(|v| v.round().clamp(0.0, 255.0) as u8).collect();
    values.sort_unstable();
    let percentile = values[values.len() * 85 / 100] as f32;
    let target = percentile.clamp(236.0, 250.0);

    let mut dst = src.to_vec();
    dst.par_chunks_mut(w * 3).enumerate().for_each(|(y, out_row)| {
        for x in 0..w {
            let i = y * w + x;
            let bright = luma[i] > bg[i] - 34.0;
            if bright {
                let delta = ((target - bg[i]) * 0.5).clamp(-12.0, 28.0);
                for c in 0..3 {
                    let v = src[i * 3 + c] as f32 + delta;
                    out_row[x * 3 + c] = v.round().clamp(0.0, 255.0) as u8;
                }
            } else {
                out_row[x * 3..x * 3 + 3].copy_from_slice(&src[i * 3..i * 3 + 3]);
            }
        }
    });
    ImageBuffer::from_raw(w as u32, h as u32, dst).unwrap_or_else(|| img.clone())
}

/// Gentle luma-only unsharp with a threshold, so noise is not amplified.
fn manga_sharpen(img: &RgbImage) -> RgbImage {
    let (w, h) = (img.width() as usize, img.height() as usize);
    if w < 4 || h < 4 {
        return img.clone();
    }
    let src = img.as_raw();
    let luma: Vec<f32> = (0..w * h).map(|i| luma_at(src, i * 3)).collect();
    let blur = box_blur_luma(&luma, w, h, 1);
    let mut dst = src.to_vec();
    dst.par_chunks_mut(w * 3).enumerate().for_each(|(y, out_row)| {
        for x in 0..w {
            let i = y * w + x;
            let diff = luma[i] - blur[i];
            let amount = if diff.abs() > 2.5 { 0.62 } else { 0.0 };
            let delta = diff * amount;
            for c in 0..3 {
                let v = src[i * 3 + c] as f32 + delta;
                out_row[x * 3 + c] = v.round().clamp(0.0, 255.0) as u8;
            }
        }
    });
    ImageBuffer::from_raw(w as u32, h as u32, dst).unwrap_or_else(|| img.clone())
}

fn upscale_image_rust(raw_bytes: &[u8]) -> Result<Vec<u8>, String> {
    let mut reader = image::ImageReader::new(Cursor::new(raw_bytes))
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(16_384);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let decoded = reader.decode().map_err(|e| e.to_string())?;
    let rgb = decoded.to_rgb8();
    let (w, h) = (rgb.width(), rgb.height());
    if w == 0 || h == 0 || u64::from(w) * u64::from(h) > 16_000_000 {
        return Err("Image dimensions exceed upscale limits".to_string());
    }

    // Exact 2x where possible; cap very tall pages to keep PNG cache sane.
    let max_side = 3200u32;
    let scale = if w.max(h) * 2 > max_side {
        max_side as f32 / w.max(h) as f32
    } else {
        2.0
    };
    let nw = (w as f32 * scale).round().max(1.0) as u32;
    let nh = (h as f32 * scale).round().max(1.0) as u32;

    let denoised = manga_denoise(&rgb);
    let cleaned = normalize_paper(&denoised);
    let resized = imageops::resize(&cleaned, nw, nh, FilterType::Lanczos3);
    let processed = manga_sharpen(&resized);

    let mut out = Vec::with_capacity((nw as usize) * (nh as usize) * 3);
    PngEncoder::new(&mut out)
        .write_image(processed.as_raw(), nw, nh, ColorType::Rgb8.into())
        .map_err(|e| e.to_string())?;
    Ok(out)
}

fn write_cache_image(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut temp = tempfile::NamedTempFile::new_in(cache_dir())?;
    temp.write_all(bytes)?;
    temp.persist(path)?;
    Ok(())
}

fn get_or_fetch_page_bytes(
    target_url: &str,
    referer: Option<&str>,
    up_mode: &str,
    cookie: Option<&str>,
) -> Result<Vec<u8>, String> {
    // Include the session in the cache key: a guest response (block page) must
    // never be reused after the user logs in.
    let cache_key = serde_json::json!([target_url, referer.unwrap_or(""), cookie.unwrap_or(""), "v3"]).to_string();
    let raw_hash = hash_key(&cache_key);
    let raw_cache_path = cache_dir().join(format!("{raw_hash}.raw"));
    let needs_rust_upscale = up_mode == "rust_manga_hq";
    let up_cache_path = if needs_rust_upscale {
        Some(cache_dir().join(format!("{raw_hash}_hq3.png")))
    } else {
        None
    };

    if let Some(ref up_path) = up_cache_path {
        if let Ok(cached_up) = fs::read(up_path) {
            if image_type(&cached_up).is_some() {
                return Ok(cached_up);
            }
        }
    }

    let raw_bytes = match fs::read(&raw_cache_path) {
        Ok(b) if image_type(&b).is_some() => b,
        _ => {
            let b = fetch_bytes(target_url, referer, cookie)?;
            let _ = write_cache_image(&raw_cache_path, &b);
            b
        }
    };

    if needs_rust_upscale {
        if let Ok(up_bytes) = upscale_image_rust(&raw_bytes) {
            if let Some(ref up_path) = up_cache_path {
                let _ = write_cache_image(up_path, &up_bytes);
            }
            return Ok(up_bytes);
        }
    }

    Ok(raw_bytes)
}

fn download_chapter(payload: DownloadChapterPayload) -> Result<DownloadChapterResponse, Box<dyn std::error::Error>> {
    if payload.pages.is_empty() {
        return Err("Chapter has no pages".into());
    }

    let manga_dir = downloads_dir().join(sanitize_filename(&payload.manga_title));
    fs::create_dir_all(&manga_dir)?;
    let stage = tempfile::Builder::new().prefix(".partial-").tempdir_in(&manga_dir)?;
    let pages_dir = stage.path().join("pages");
    let archive = stage.path().join("chapter.cbz");
    fs::create_dir(&pages_dir)?;
    let mut zip = ZipWriter::new(BufWriter::new(fs::File::create(&archive)?));
    let zip_opts = FileOptions::default().compression_method(CompressionMethod::Stored);
    let upscale = payload.upscale.as_deref().unwrap_or("off");
    let width = payload.pages.len().to_string().len().max(3);

    for (index, page) in payload.pages.iter().enumerate() {
        let number = index + 1;
        let bytes = get_or_fetch_page_bytes(&page.url, page.referer.as_deref(), upscale, page.cookie.as_deref())
            .map_err(|error| format!("Page {number}: {error}"))?;
        let (_, ext) = image_type(&bytes).ok_or("Unsupported image format")?;
        let name = format!("{number:0width$}.{ext}");
        fs::write(pages_dir.join(&name), &bytes)?;
        zip.start_file(&name, zip_opts)?;
        zip.write_all(&bytes)?;
    }
    zip.finish()?.into_inner()?.sync_all()?;

    let _publish = DOWNLOAD_PUBLISH.lock().unwrap_or_else(|e| e.into_inner());
    let chapter = sanitize_filename(&payload.chapter_title);
    let (dir, cbz) = (1..)
        .map(|index| {
            let name = if index == 1 { chapter.clone() } else { format!("{chapter} ({index})") };
            (manga_dir.join(&name), manga_dir.join(format!("{name}.cbz")))
        })
        .find(|(dir, cbz)| !dir.exists() && !cbz.exists())
        .ok_or("No available destination")?;
    fs::rename(&pages_dir, &dir)?;
    if let Err(error) = fs::rename(&archive, &cbz) {
        let _ = fs::rename(&dir, &pages_dir);
        return Err(error.into());
    }

    Ok(DownloadChapterResponse {
        ok: true,
        dir: dir.to_string_lossy().into_owned(),
        cbz: cbz.to_string_lossy().into_owned(),
        count: payload.pages.len(),
        error: None,
    })
}

// ============================================================================
// PROTOCOL HANDLERS (app://, mhttp://, mimg://)
// ============================================================================

fn handle_app_request(req: http::Request<Vec<u8>>) -> Response<Cow<'static, [u8]>> {
    let uri_path = req.uri().path().trim_start_matches('/');
    let rel = if uri_path.is_empty() { "index.html" } else { uri_path };

    let asset = Asset::get(rel);

    match asset {
        Some(file) => {
            let mime = asset_mime(rel);
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime)
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .body(Cow::Owned(file.data.into_owned()))
                .unwrap()
        }
        None => Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
            .body(Cow::Borrowed(b"Not found" as &[u8]))
            .unwrap(),
    }
}

fn json_ok_response<T: Serialize>(val: &T) -> Response<Cow<'static, [u8]>> {
    let bytes = serde_json::to_vec(val).unwrap_or_default();
    Response::builder()
        .status(StatusCode::OK)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, APP_ORIGIN)
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "x-upstream-status")
        .header("x-upstream-status", "200")
        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
        .body(Cow::Owned(bytes))
        .unwrap()
}

fn proxy_response(status: u16, body: Vec<u8>) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_GATEWAY))
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, APP_ORIGIN)
        .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "x-upstream-status")
        .header("x-upstream-status", status.to_string())
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(Cow::Owned(if matches!(status, 204 | 205 | 304) { Vec::new() } else { body }))
        .unwrap()
}

fn handle_mhttp_async(req: http::Request<Vec<u8>>, responder: RequestAsyncResponder, events: tao::event_loop::EventLoopProxy<AppEvent>) {
    if req.headers().get(header::ORIGIN).and_then(|value| value.to_str().ok()) != Some(APP_ORIGIN) {
        responder.respond(proxy_response(403, Vec::new()));
        return;
    }
    if req.method() == http::Method::OPTIONS {
        let resp = Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, APP_ORIGIN)
            .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, POST, OPTIONS")
            .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "*")
            .header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "x-upstream-status")
            .body(Cow::Borrowed(&b""[..]))
            .unwrap();
        responder.respond(resp);
        return;
    }

    let path = req.uri().path().to_string();
    let expected = if path == "/cache-stats" { http::Method::GET } else { http::Method::POST };
    if req.method() != expected {
        responder.respond(proxy_response(405, Vec::new()));
        return;
    }
    let body_bytes = req.into_body();

    rayon::spawn(move || {
        if path == "/app-update/check" {
            let result = match app_update::check() {
                Ok(update) => serde_json::json!({ "current": app_update::VERSION, "update": update }),
                Err(error) => serde_json::json!({ "current": app_update::VERSION, "error": error.to_string() }),
            };
            responder.respond(json_ok_response(&result));
            return;
        }

        if path == "/app-update/install" {
            #[derive(Deserialize)]
            struct InstallRequest { version: String }
            let result = serde_json::from_slice::<InstallRequest>(&body_bytes)
                .map_err(Box::<dyn std::error::Error>::from)
                .and_then(|request| app_update::stage_and_launch(&request.version));
            match result {
                Ok(()) => {
                    responder.respond(json_ok_response(&serde_json::json!({ "ok": true })));
                    let _ = events.send_event(AppEvent::RestartForUpdate);
                }
                Err(error) => responder.respond(json_ok_response(&serde_json::json!({ "error": error.to_string() }))),
            }
            return;
        }

        if path == "/configure-cache" {
            if let Ok(cfg) = serde_json::from_slice::<CacheConfigPayload>(&body_bytes) {
                let limit = cfg.limit_mb.clamp(500, 10_000);
                let ttl = cfg.ttl_days.min(365);
                if let Ok(mut guard) = cache_config().write() {
                    *guard = CacheConfig { limit_mb: limit, ttl_days: ttl };
                }
                let (freed, files) = cache_cleanup(limit, ttl);
                responder.respond(json_ok_response(&serde_json::json!({
                    "ok": true, "freed": freed, "files": files
                })));
                return;
            }
        }

        if path == "/cache-stats" {
            let (bytes, files) = cache_stats();
            responder.respond(json_ok_response(&serde_json::json!({ "bytes": bytes, "files": files })));
            return;
        }

        if path == "/clear-cache" {
            cache_cleanup(0, 0);
            let (bytes, files) = cache_stats();
            responder.respond(json_ok_response(&serde_json::json!({ "bytes": bytes, "files": files })));
            return;
        }

        if path == "/prepare-chapter" {
            if let Ok(payload) = serde_json::from_slice::<PrepareChapterPayload>(&body_bytes) {
                let total = payload.pages.len();
                rayon::spawn(move || {
                    for page in payload.pages {
                        let _ = get_or_fetch_page_bytes(
                            &page.url,
                            page.referer.as_deref(),
                            &payload.upscale,
                            page.cookie.as_deref(),
                        );
                    }
                    let cfg = *cache_config().read().unwrap_or_else(|e| e.into_inner());
                    let _ = cache_cleanup(cfg.limit_mb, cfg.ttl_days);
                    responder.respond(json_ok_response(&serde_json::json!({
                        "ok": true, "total": total
                    })));
                });
                return;
            }
        }

        if path == "/download-chapter" {
            let result = serde_json::from_slice::<DownloadChapterPayload>(&body_bytes)
                .map_err(Box::<dyn std::error::Error>::from)
                .and_then(download_chapter);
            responder.respond(json_ok_response(&result.unwrap_or_else(|error| {
                DownloadChapterResponse {
                    ok: false,
                    dir: String::new(),
                    cbz: String::new(),
                    count: 0,
                    error: Some(error.to_string()),
                }
            })));
            return;
        }

        if path == "/offline-pages" {
            let result = serde_json::from_slice::<OpenFolderPayload>(&body_bytes).ok()
                .and_then(|payload| offline::pages(&downloads_dir(), Path::new(&payload.path)).ok());
            responder.respond(json_ok_response(&serde_json::json!({ "pages": result })));
            return;
        }

        if path == "/open-folder" {
            let root = downloads_dir();
            if let Ok(payload) = serde_json::from_slice::<OpenFolderPayload>(&body_bytes) {
                let target = if payload.path.is_empty() {
                    root.clone()
                } else {
                    PathBuf::from(&payload.path)
                };
                if let (Ok(root), Ok(resolved)) = (root.canonicalize(), target.canonicalize()) {
                    if resolved.starts_with(root) && resolved.is_dir() {
                        let ok = Command::new("explorer.exe").arg(target).spawn().is_ok();
                        responder.respond(json_ok_response(&serde_json::json!({ "ok": ok })));
                        return;
                    }
                }
            }
            responder.respond(proxy_response(400, b"Invalid downloads folder".to_vec()));
            return;
        }

        if path != "/proxy" {
            responder.respond(proxy_response(400, b"Invalid request".to_vec()));
            return;
        }
        let parsed: Result<ProxyPayload, _> = serde_json::from_slice(&body_bytes);
        let payload = match parsed {
            Ok(p) => p,
            Err(e) => {
                responder.respond(proxy_response(400, format!("Invalid proxy JSON: {e}").into_bytes()));
                return;
            }
        };

        let opts = payload.opts.unwrap_or_default();
        let method = opts.method.unwrap_or_else(|| "GET".to_string()).to_uppercase();
        if http_url(&payload.url).is_none() || http::Method::from_bytes(method.as_bytes()).is_err() {
            responder.respond(proxy_response(400, b"Invalid upstream request".to_vec()));
            return;
        }
        let is_md = payload.url.contains("mangadex.org") || payload.url.contains("mangadex.network");
        let is_remanga = payload.url.contains("remanga.org") || payload.url.contains("re-manga.org");
        let ua = if is_md { MANGADEX_UA } else { CHROME_UA };

        let mut ureq_req = http_agent().request(&method, &payload.url);
        ureq_req = ureq_req
            .set("User-Agent", ua)
            .set("Accept", "application/json, text/html, */*;q=0.8")
            .set("Accept-Language", "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7");

        let mut curl_headers = vec![
            ("User-Agent".to_string(), ua.to_string()),
            (
                "Accept".to_string(),
                "application/json, text/html, */*;q=0.8".to_string(),
            ),
            (
                "Accept-Language".to_string(),
                "ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7".to_string(),
            ),
        ];

        let mut has_credentials = false;
        if let Some(hdrs) = opts.headers {
            for (k, v) in hdrs {
                if is_md {
                    let lk = k.to_ascii_lowercase();
                    if lk == "referer" || lk == "origin" || lk == "user-agent" {
                        continue;
                    }
                }
                ureq_req = ureq_req.set(&k, &v);
                if k.eq_ignore_ascii_case("cookie") || k.eq_ignore_ascii_case("authorization") {
                    has_credentials = true;
                    continue;
                }
                curl_headers.push((k, v));
            }
        }

        let result = if let Some(ref b) = opts.body {
            ureq_req.send_string(b)
        } else {
            ureq_req.call()
        };

        let (mut status_code, mut resp_bytes) = match result {
            Ok(resp) => {
                let code = resp.status();
                let mut buf = Vec::new();
                let _ = resp.into_reader().take(20 * 1024 * 1024).read_to_end(&mut buf);
                (code, buf)
            }
            Err(ureq::Error::Status(code, resp)) => {
                let mut buf = Vec::new();
                let _ = resp.into_reader().take(5 * 1024 * 1024).read_to_end(&mut buf);
                (code, buf)
            }
            Err(ureq::Error::Transport(t)) => (502, format!("Transport error: {t}").into_bytes()),
        };

        if !has_credentials && matches!(status_code, 403 | 502 | 503) {
            if let Some((c_code, c_bytes)) = curl_fetch(
                &payload.url,
                &method,
                &curl_headers,
                opts.body.as_deref(),
                is_remanga,
            ) {
                if (200..400).contains(&c_code) {
                    status_code = c_code;
                    resp_bytes = c_bytes;
                }
            }
            if (status_code == 403 || status_code == 502) && is_remanga {
                if let Some((c_code, c_bytes)) = curl_fetch(
                    &payload.url,
                    &method,
                    &curl_headers,
                    opts.body.as_deref(),
                    false,
                ) {
                    if (200..400).contains(&c_code) {
                        status_code = c_code;
                        resp_bytes = c_bytes;
                    }
                }
            }
        }

        // Keep upstream HTTP errors in the header to avoid browser redirects.
        let mut response = proxy_response(200, resp_bytes);
        if let Ok(status) = header::HeaderValue::from_str(&status_code.to_string()) {
            response.headers_mut().insert("x-upstream-status", status);
        }
        responder.respond(response);
    });
}

fn handle_mimg_async(req: http::Request<Vec<u8>>, responder: RequestAsyncResponder) {
    let uri_str = req.uri().to_string();
    rayon::spawn(move || {
        let parsed = Url::parse(&uri_str).or_else(|_| Url::parse(&format!("http://mimg.localhost{uri_str}")));
        let Ok(url_obj) = parsed else {
            responder.respond(
                Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .body(Cow::Borrowed(&b"Bad URL"[..]))
                    .unwrap(),
            );
            return;
        };

        if url_obj.path() == "/offline" {
            let bytes = url_obj.query_pairs().find(|(key, _)| key == "path")
                .and_then(|(_, path)| offline::resolve(&downloads_dir(), Path::new(path.as_ref())).ok())
                .filter(|path| offline::is_page(path))
                .and_then(|path| fs::read(path).ok());
            let response = match bytes {
                Some(bytes) => match image_type(&bytes) {
                    Some((mime, _)) => Response::builder().header(header::CONTENT_TYPE, mime)
                        .header(header::CACHE_CONTROL, "no-store")
                        .body(Cow::Owned(bytes)).unwrap(),
                    None => proxy_response(404, Vec::new()),
                },
                None => proxy_response(404, Vec::new()),
            };
            responder.respond(response);
            return;
        }

        let mut target_url = String::new();
        let mut referer = String::new();
        let mut up_mode = String::from("off");
        let mut cookie = String::new();

        for (k, v) in url_obj.query_pairs() {
            match k.as_ref() {
                "u" => target_url = v.into_owned(),
                "r" => referer = v.into_owned(),
                "up" => up_mode = v.into_owned(),
                "c" => cookie = v.into_owned(),
                _ => {}
            }
        }

        if target_url.is_empty() {
            responder.respond(
                Response::builder()
                    .status(StatusCode::BAD_REQUEST)
                    .body(Cow::Borrowed(&b"Missing u param"[..]))
                    .unwrap(),
            );
            return;
        }

        match get_or_fetch_page_bytes(&target_url, Some(&referer), &up_mode, Some(&cookie)) {
            Ok(final_bytes) => {
                let mime = image_type(&final_bytes).map_or("application/octet-stream", |(mime, _)| mime);
                responder.respond(
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, mime)
                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                        .header(header::CACHE_CONTROL, "no-store")
                        .body(Cow::Owned(final_bytes))
                        .unwrap(),
                );
            }
            Err(e) => {
                responder.respond(
                    Response::builder()
                        .status(StatusCode::BAD_GATEWAY)
                        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                        .body(Cow::Owned(format!("Image fetch failed: {e}").into_bytes()))
                        .unwrap(),
                );
            }
        }
    });
}

fn main() -> wry::Result<()> {
    let _ = rayon::ThreadPoolBuilder::new().num_threads(6).build_global();

    let event_loop: EventLoop<AppEvent> = EventLoopBuilder::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let account_proxy = event_loop.create_proxy();
    let update_proxy = event_loop.create_proxy();
    let _ = cache_cleanup(2048, 7);
    let window = WindowBuilder::new()
        .with_title("MangaReader")
        .with_window_icon(render_window_icon(64))
        .with_inner_size(LogicalSize::new(1280.0, 820.0))
        .with_min_inner_size(LogicalSize::new(900.0, 600.0))
        .with_theme(Some(Theme::Dark))
        .build(&event_loop)
        .expect("Failed to create window");

    let webview = WebViewBuilder::new()
        .with_initialization_script("window.__RUST_BACKEND__ = true;")
        .with_navigation_handler(|url| is_app_url(&url))
        .with_new_window_req_handler(|value| {
            if let Some(url) = http_url(&value) {
                if url.scheme() == "https" && url.host_str() == Some("anilist.co") {
                    let _ = Command::new("explorer.exe").arg(url.as_str()).spawn();
                }
            }
            false
        })
        .with_ipc_handler(move |req| {
            if !is_app_url(&req.uri().to_string()) {
                return;
            }
            if let Ok(value) = serde_json::from_str::<serde_json::Value>(req.body()) {
                if let (Some(action), Some(source)) = (
                    value.get("action").and_then(|v| v.as_str()),
                    value.get("sourceId").and_then(|v| v.as_str()),
                ) {
                    if action != "open-source-reader" && account_site(source).is_none() { return; }
                    let event = match action {
                        "open-source-browser" if matches!(source, "allhen" | "hentailib") => {
                            if let Some(url) = value.get("url").and_then(|v| v.as_str())
                                .and_then(|url| source_reader_url(source, url)) {
                                let _ = Command::new("explorer.exe").arg(url.as_str()).spawn();
                            }
                            return;
                        }
                        "open-source-reader" => {
                            let Some(url) = value.get("url").and_then(|v| v.as_str())
                                .and_then(|url| source_reader_url(source, url)) else { return };
                            AppEvent::OpenSourceReader(source.to_string(), url.into())
                        }
                        "open-account" => AppEvent::OpenAccount(source.to_string()),
                        "read-account-page" => AppEvent::ReadAccountPage(source.to_string()),
                        "read-account-cookies" => AppEvent::ReadAccountCookies(source.to_string()),
                        _ => return,
                    };
                    let _ = proxy.send_event(event);
                }
            }
        })
        .with_custom_protocol("app".into(), |_id, req| handle_app_request(req))
        .with_asynchronous_custom_protocol("mhttp".into(), move |_id, req, responder| {
            handle_mhttp_async(req, responder, update_proxy.clone());
        })
        .with_asynchronous_custom_protocol("mimg".into(), |_id, req, responder| {
            handle_mimg_async(req, responder);
        })
        .with_url("http://app.localhost/index.html")
        .build(&window)?;

    let main_id = window.id();
    let mut account_windows: HashMap<String, (tao::window::Window, wry::WebView)> = HashMap::new();
    let mut reader_windows: HashMap<String, (tao::window::Window, wry::WebView)> = HashMap::new();
    event_loop.run(move |event, target, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(AppEvent::RestartForUpdate) => *control_flow = ControlFlow::Exit,
            Event::UserEvent(AppEvent::OpenSourceReader(source, value)) => {
                let Some(url) = source_reader_url(&source, &value) else { return };
                if let Some((reader_window, reader_view)) = reader_windows.get(&source) {
                    if reader_view.url().ok().as_deref() != Some(url.as_str()) {
                        let _ = reader_view.load_url(url.as_str());
                    }
                    reader_window.set_minimized(false);
                    reader_window.set_focus();
                    return;
                }
                if let Ok(reader_window) = WindowBuilder::new()
                    .with_title(format!("MangaReader — {}", url.host_str().unwrap_or(&source)))
                    .with_window_icon(render_window_icon(64))
                    .with_inner_size(LogicalSize::new(1080.0, 800.0))
                    .with_theme(Some(Theme::Dark))
                    .build(target)
                {
                    let nav_source = source.clone();
                    let popup_source = source.clone();
                    let popup_proxy = account_proxy.clone();
                    let reader = WebViewBuilder::new()
                        .with_navigation_handler(move |value| source_reader_url(&nav_source, &value).is_some())
                        .with_new_window_req_handler(move |value| {
                            if let Some(url) = source_reader_url(&popup_source, &value) {
                                let _ = popup_proxy.send_event(AppEvent::OpenSourceReader(popup_source.clone(), url.into()));
                            }
                            false
                        })
                        .with_url(url.as_str())
                        .build(&reader_window);
                    if let Ok(reader_view) = reader {
                        reader_windows.insert(source, (reader_window, reader_view));
                    }
                }
            }
            Event::UserEvent(AppEvent::OpenAccount(source)) => {
                if let Some((account_window, _)) = account_windows.get(&source) {
                    account_window.set_visible(true);
                    account_window.set_focus();
                    return;
                }
                if let Some(url) = account_site(&source) {
                    if let Ok(account_window) = WindowBuilder::new()
                        .with_title(format!("MangaReader — {source}"))
                        .with_inner_size(LogicalSize::new(1000.0, 760.0))
                        .build(target)
                    {
                        if let Ok(account_view) = WebViewBuilder::new().with_url(url).build(&account_window) {
                            account_windows.insert(source, (account_window, account_view));
                        }
                    }
                }
            }
            Event::UserEvent(AppEvent::ReadAccountPage(source)) => {
                if let Some((_, account_view)) = account_windows.get(&source) {
                    if !account_view.url().is_ok_and(|url| is_account_url(&source, &url)) {
                        return;
                    }
                    let callback_proxy = account_proxy.clone();
                    let script = account_page_script(&source);
                    let _ = account_view.evaluate_script_with_callback(&script, move |result| {
                        let _ = callback_proxy.send_event(AppEvent::AccountPageResult(result));
                    });
                }
            }
            Event::UserEvent(AppEvent::ReadAccountCookies(source)) => {
                let cookie_view = account_windows.get(&source).map_or(&webview, |(_, view)| view);
                publish_account_cookies(&source, cookie_view, &webview);
            }
            Event::UserEvent(AppEvent::AccountPageResult(result)) => {
                let js = format!("window.dispatchEvent(new CustomEvent('account-page-result', {{detail: {result}}}));");
                let _ = webview.evaluate_script(&js);
            }
            Event::WindowEvent { event: WindowEvent::CloseRequested, window_id, .. } => {
                if window_id == main_id {
                    *control_flow = ControlFlow::Exit;
                } else {
                    if let Some((window, account)) = account_windows.get("allhen") {
                        if window.id() == window_id {
                            publish_account_cookies("allhen", account, &webview);
                        }
                    }
                    account_windows.retain(|_, (w, _)| w.id() != window_id);
                    reader_windows.retain(|_, (w, _)| w.id() != window_id);
                }
            }
            _ => {}
        }
    })
}
