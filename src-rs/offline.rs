use std::{fs, io, path::{Path, PathBuf}};

pub fn resolve(root: &Path, path: &Path) -> io::Result<PathBuf> {
    let root = root.canonicalize()?;
    let path = path.canonicalize()?;
    if path == root || !path.starts_with(root) {
        return Err(io::Error::new(io::ErrorKind::PermissionDenied, "Outside downloads folder"));
    }
    Ok(path)
}

pub fn is_page(path: &Path) -> bool {
    path.file_stem().and_then(|value| value.to_str())
        .is_some_and(|stem| !stem.is_empty() && stem.bytes().all(|byte| byte.is_ascii_digit()))
        && path.extension().and_then(|value| value.to_str())
            .is_some_and(|ext| matches!(ext, "png" | "jpg" | "jpeg" | "webp" | "gif" | "avif" | "bmp" | "ico"))
}

pub fn pages(root: &Path, directory: &Path) -> io::Result<Vec<String>> {
    let directory = resolve(root, directory)?;
    let mut pages = Vec::new();
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        if entry.file_type()?.is_file() && is_page(&entry.path()) {
            pages.push(entry.path().to_string_lossy().into_owned());
        }
    }
    pages.sort_unstable();
    Ok(pages)
}
