// Per-instance management used by the instance "Settings" page (Prism-style
// tabs): rich mod/resource-pack/shader listings with icons, enable/disable,
// the tile photo, and notes.

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Serialize;
use sha1::{Digest, Sha1};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use tauri::AppHandle;

use crate::{instance_path, project_type_folder, read_instance};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstanceFileEntry {
    /// Real on-disk name (ends with ".disabled" when the file is switched off).
    filename: String,
    enabled: bool,
    display_name: String,
    version: Option<String>,
    /// Unix seconds.
    modified: i64,
    size: u64,
    /// data: URL of the icon found inside the jar/zip, if any.
    icon: Option<String>,
    homepage: Option<String>,
    is_dir: bool,
}

#[derive(Default)]
struct FileMeta {
    name: Option<String>,
    version: Option<String>,
    icon: Option<String>,
    homepage: Option<String>,
}

fn read_zip_entry(archive: &mut zip::ZipArchive<fs::File>, name: &str, limit: u64) -> Option<Vec<u8>> {
    let file = archive.by_name(name.trim_start_matches('/')).ok()?;
    let mut buffer = Vec::new();
    let mut reader = file.take(limit);
    reader.read_to_end(&mut buffer).ok()?;
    Some(buffer)
}

fn image_data_url(name: &str, bytes: &[u8]) -> String {
    let lower = name.to_lowercase();
    let mime = if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else {
        "image/png"
    };
    format!("data:{mime};base64,{}", STANDARD.encode(bytes))
}

fn toml_value(text: &str, key: &str) -> Option<String> {
    for line in text.lines() {
        let line = line.trim();
        let Some(rest) = line.strip_prefix(key) else { continue };
        let Some(rest) = rest.trim_start().strip_prefix('=') else { continue };
        let value = rest.trim().trim_matches(|c| c == '"' || c == '\'');
        if !value.is_empty() {
            return Some(value.to_string());
        }
    }
    None
}

fn icon_from_value(value: &serde_json::Value) -> Option<String> {
    match value {
        serde_json::Value::String(path) => Some(path.clone()),
        // fabric/quilt allow {"16": "a.png", "128": "b.png"} -- take the largest.
        serde_json::Value::Object(map) => map
            .iter()
            .filter_map(|(size, path)| Some((size.parse::<u32>().ok()?, path.as_str()?.to_string())))
            .max_by_key(|(size, _)| *size)
            .map(|(_, path)| path),
        _ => None,
    }
}

fn manifest_version(archive: &mut zip::ZipArchive<fs::File>) -> Option<String> {
    let bytes = read_zip_entry(archive, "META-INF/MANIFEST.MF", 64 * 1024)?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    text.lines()
        .find_map(|line| line.strip_prefix("Implementation-Version:").map(|v| v.trim().to_string()))
        .filter(|v| !v.is_empty())
}

fn read_mod_meta(path: &Path) -> FileMeta {
    let mut meta = FileMeta::default();
    let Ok(file) = fs::File::open(path) else { return meta };
    let Ok(mut archive) = zip::ZipArchive::new(file) else { return meta };
    let mut icon_path: Option<String> = None;

    if let Some(bytes) = read_zip_entry(&mut archive, "fabric.mod.json", 512 * 1024) {
        if let Ok(json) = serde_json::from_slice::<serde_json::Value>(&bytes) {
            meta.name = json["name"].as_str().map(str::to_string);
            meta.version = json["version"].as_str().map(str::to_string);
            meta.homepage = json["contact"]["homepage"].as_str().map(str::to_string);
            icon_path = icon_from_value(&json["icon"]);
        }
    } else if let Some(bytes) = read_zip_entry(&mut archive, "quilt.mod.json", 512 * 1024) {
        if let Ok(json) = serde_json::from_slice::<serde_json::Value>(&bytes) {
            let loader = &json["quilt_loader"];
            meta.name = loader["metadata"]["name"].as_str().map(str::to_string);
            meta.version = loader["version"].as_str().map(str::to_string);
            meta.homepage = loader["metadata"]["contact"]["homepage"].as_str().map(str::to_string);
            icon_path = icon_from_value(&loader["metadata"]["icon"]);
        }
    } else {
        for toml_name in ["META-INF/neoforge.mods.toml", "META-INF/mods.toml"] {
            if let Some(bytes) = read_zip_entry(&mut archive, toml_name, 512 * 1024) {
                let text = String::from_utf8_lossy(&bytes).into_owned();
                meta.name = toml_value(&text, "displayName");
                meta.version = toml_value(&text, "version");
                meta.homepage = toml_value(&text, "displayURL");
                icon_path = toml_value(&text, "logoFile");
                break;
            }
        }
        if meta.version.as_deref().map_or(true, |v| v.contains("${")) {
            meta.version = manifest_version(&mut archive);
        }
    }

    meta.icon = icon_path.and_then(|icon| {
        read_zip_entry(&mut archive, &icon, 400 * 1024).map(|bytes| image_data_url(&icon, &bytes))
    });
    meta
}

fn read_pack_meta(path: &Path) -> FileMeta {
    let mut meta = FileMeta::default();
    let Ok(file) = fs::File::open(path) else { return meta };
    let Ok(mut archive) = zip::ZipArchive::new(file) else { return meta };
    meta.icon = read_zip_entry(&mut archive, "pack.png", 400 * 1024).map(|bytes| image_data_url("pack.png", &bytes));
    meta
}

/// Lists a mods / resourcepacks / shaderpacks folder with everything the
/// Prism-style table needs (icon, name, version, modified, enabled).
#[tauri::command]
pub async fn list_instance_files(app: AppHandle, name: String, category: String) -> Result<Vec<InstanceFileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || list_instance_files_impl(app, name, category))
        .await
        .map_err(|error| error.to_string())?
}

fn list_instance_files_impl(app: AppHandle, name: String, category: String) -> Result<Vec<InstanceFileEntry>, String> {
    let folder = project_type_folder(&category)?;
    let dir = instance_path(&app, &name)?.join(folder);
    let Ok(read) = fs::read_dir(&dir) else { return Ok(Vec::new()) };
    let mut result = Vec::new();
    for entry in read.filter_map(Result::ok) {
        let path = entry.path();
        let Some(filename) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else { continue };
        let is_dir = path.is_dir();
        let enabled = !filename.ends_with(".disabled");
        let logical = filename.trim_end_matches(".disabled").to_string();
        let lower = logical.to_lowercase();
        let is_archive = lower.ends_with(".jar") || lower.ends_with(".zip");
        if !is_dir && !is_archive {
            continue;
        }
        let fs_meta = entry.metadata().ok();
        let modified = fs_meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let size = fs_meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let meta = if is_dir {
            FileMeta::default()
        } else if category == "mod" {
            read_mod_meta(&path)
        } else if category == "resourcepack" {
            read_pack_meta(&path)
        } else {
            FileMeta::default()
        };
        let fallback_name = logical.trim_end_matches(".jar").trim_end_matches(".zip").to_string();
        result.push(InstanceFileEntry {
            filename,
            enabled,
            display_name: meta.name.filter(|n| !n.trim().is_empty()).unwrap_or(fallback_name),
            version: meta.version,
            modified,
            size,
            icon: meta.icon,
            homepage: meta.homepage,
            is_dir,
        });
    }
    result.sort_by_key(|item| item.display_name.to_lowercase());
    Ok(result)
}

/// Switches a file on/off the way Prism does: a ".disabled" suffix.
#[tauri::command]
pub async fn set_instance_file_enabled(app: AppHandle, name: String, category: String, filename: String, enabled: bool) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let folder = project_type_folder(&category)?;
        let dir = instance_path(&app, &name)?.join(folder);
        let safe = PathBuf::from(&filename).file_name().ok_or("Invalid file name.")?.to_owned();
        let current = safe.to_string_lossy().into_owned();
        let target = if enabled {
            current.trim_end_matches(".disabled").to_string()
        } else if current.ends_with(".disabled") {
            current.clone()
        } else {
            format!("{current}.disabled")
        };
        if target == current {
            return Ok(());
        }
        fs::rename(dir.join(&safe), dir.join(target)).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn browse_image_file() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        Ok(rfd::FileDialog::new()
            .set_title("Choose a photo")
            .add_filter("Images", &["png", "jpg", "jpeg", "webp", "gif"])
            .pick_file()
            .map(|path| path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Copies a picked image into the instance folder and records it as the
/// tile photo. A fresh file name each time keeps the webview from showing a
/// cached copy of the previous picture.
#[tauri::command]
pub async fn set_instance_icon(app: AppHandle, name: String, source_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let source = PathBuf::from(&source_path);
        if !source.is_file() {
            return Err("The selected image could not be found.".to_string());
        }
        let extension = source.extension().and_then(|e| e.to_str()).unwrap_or("png").to_lowercase();
        if !["png", "jpg", "jpeg", "webp", "gif"].contains(&extension.as_str()) {
            return Err("Unsupported image type.".to_string());
        }
        let dir = instance_path(&app, &name)?;
        let mut instance = read_instance(&dir)?;
        if let Ok(read) = fs::read_dir(&dir) {
            for entry in read.filter_map(Result::ok) {
                let file_name = entry.file_name().to_string_lossy().into_owned();
                if file_name.starts_with("icon.") || file_name.starts_with("icon-") {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
        let stamp = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
        let target = dir.join(format!("icon-{stamp}.{extension}"));
        fs::copy(&source, &target).map_err(|error| error.to_string())?;
        let stored = target.to_string_lossy().into_owned();
        instance.icon_path = Some(stored.clone());
        fs::write(
            dir.join("instance.json"),
            serde_json::to_string_pretty(&instance).map_err(|error| error.to_string())?,
        )
        .map_err(|error| error.to_string())?;
        Ok(stored)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn read_instance_notes(app: AppHandle, name: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = instance_path(&app, &name)?;
        Ok(fs::read_to_string(dir.join("notes.txt")).unwrap_or_default())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn write_instance_notes(app: AppHandle, name: String, notes: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = instance_path(&app, &name)?;
        fs::write(dir.join("notes.txt"), notes).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHash {
    filename: String,
    sha1: String,
}

/// SHA-1 of every jar/zip in a content folder. Modrinth can identify a file
/// (and tell whether a newer version exists) from this hash alone.
#[tauri::command]
pub async fn hash_instance_files(app: AppHandle, name: String, category: String) -> Result<Vec<FileHash>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let folder = project_type_folder(&category)?;
        let dir = instance_path(&app, &name)?.join(folder);
        let Ok(read) = fs::read_dir(&dir) else { return Ok(Vec::new()) };
        let mut hashes = Vec::new();
        for entry in read.filter_map(Result::ok) {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(filename) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else { continue };
            let lower = filename.trim_end_matches(".disabled").to_lowercase();
            if !(lower.ends_with(".jar") || lower.ends_with(".zip")) {
                continue;
            }
            let Ok(mut file) = fs::File::open(&path) else { continue };
            let mut hasher = Sha1::new();
            let mut buffer = [0u8; 65536];
            loop {
                match file.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(read_bytes) => hasher.update(&buffer[..read_bytes]),
                    Err(_) => break,
                }
            }
            hashes.push(FileHash { filename, sha1: hex::encode(hasher.finalize()) });
        }
        Ok(hashes)
    })
    .await
    .map_err(|error| error.to_string())?
}

// ── "Check instance" helpers ──────────────────────────────────────────────

fn copy_dir_recursive(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)?.filter_map(Result::ok) {
        let source = entry.path();
        let target = to.join(entry.file_name());
        if source.is_dir() {
            copy_dir_recursive(&source, &target)?;
        } else {
            fs::copy(&source, &target)?;
        }
    }
    Ok(())
}

/// Copies <instance>/<folder> to <instance>/<folder>-backup-<timestamp>.
#[tauri::command]
pub async fn backup_instance_folder(app: AppHandle, name: String, folder: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !["mods", "resourcepacks", "shaderpacks"].contains(&folder.as_str()) {
            return Err("Unsupported folder.".to_string());
        }
        let dir = instance_path(&app, &name)?;
        let source = dir.join(&folder);
        if !source.is_dir() {
            return Err("Nothing to back up.".to_string());
        }
        let stamp = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let target = dir.join(format!("{folder}-backup-{stamp}"));
        copy_dir_recursive(&source, &target).map_err(|error| error.to_string())?;
        Ok(target.to_string_lossy().into_owned())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Points the instance at another Minecraft version. The loader version is
/// cleared so the launcher picks the newest one for that version at launch.
#[tauri::command]
pub async fn set_instance_version(app: AppHandle, name: String, minecraft_version: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = instance_path(&app, &name)?;
        let mut instance = read_instance(&dir)?;
        instance.minecraft_version = minecraft_version;
        instance.loader_version = None;
        fs::write(
            dir.join("instance.json"),
            serde_json::to_string_pretty(&instance).map_err(|error| error.to_string())?,
        )
        .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MissingDependency {
    mod_id: String,
    required_by: Vec<String>,
}

fn json_ids(value: &serde_json::Value) -> Vec<String> {
    match value {
        serde_json::Value::Array(items) => items
            .iter()
            .filter_map(|item| item.as_str().map(str::to_string).or_else(|| item["id"].as_str().map(str::to_string)))
            .collect(),
        _ => Vec::new(),
    }
}

/// Reads what a jar provides (its own id + "provides" + nested jars) and,
/// for top-level jars, what it needs.
fn scan_mod_archive<R: Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    depth: u8,
    top_name: Option<&str>,
    provided: &mut std::collections::HashSet<String>,
    needs: &mut Vec<(String, String)>,
) {
    let mut nested: Vec<String> = Vec::new();
    let mut display = top_name.unwrap_or("").to_string();

    let fabric = {
        let Ok(mut file) = archive.by_name("fabric.mod.json") else { return scan_quilt(archive, depth, top_name, provided, needs) };
        let mut text = Vec::new();
        let _ = file.by_ref().take(1024 * 1024).read_to_end(&mut text);
        serde_json::from_slice::<serde_json::Value>(&text).ok()
    };
    let Some(json) = fabric else { return };

    if let Some(id) = json["id"].as_str() {
        provided.insert(id.to_string());
    }
    for id in json_ids(&json["provides"]) {
        provided.insert(id);
    }
    if let Some(name) = json["name"].as_str() {
        if top_name.is_some() {
            display = name.to_string();
        }
    }
    if top_name.is_some() {
        if let Some(depends) = json["depends"].as_object() {
            for key in depends.keys() {
                needs.push((key.clone(), display.clone()));
            }
        }
    }
    if let Some(jars) = json["jars"].as_array() {
        for jar in jars {
            if let Some(path) = jar["file"].as_str() {
                nested.push(path.to_string());
            }
        }
    }
    scan_nested(archive, depth, nested, provided, needs);
}

fn scan_quilt<R: Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    depth: u8,
    top_name: Option<&str>,
    provided: &mut std::collections::HashSet<String>,
    needs: &mut Vec<(String, String)>,
) {
    let json = {
        let Ok(mut file) = archive.by_name("quilt.mod.json") else { return };
        let mut text = Vec::new();
        let _ = file.by_ref().take(1024 * 1024).read_to_end(&mut text);
        let Ok(json) = serde_json::from_slice::<serde_json::Value>(&text) else { return };
        json
    };
    let loader = &json["quilt_loader"];
    if let Some(id) = loader["id"].as_str() {
        provided.insert(id.to_string());
    }
    for id in json_ids(&loader["provides"]) {
        provided.insert(id);
    }
    if let Some(name) = top_name {
        let display = loader["metadata"]["name"].as_str().unwrap_or(name).to_string();
        for id in json_ids(&loader["depends"]) {
            needs.push((id, display.clone()));
        }
    }
    let nested: Vec<String> = loader["jars"].as_array().map(|jars| jars.iter().filter_map(|j| j.as_str().map(str::to_string)).collect()).unwrap_or_default();
    scan_nested(archive, depth, nested, provided, needs);
}

fn scan_nested<R: Read + std::io::Seek>(
    archive: &mut zip::ZipArchive<R>,
    depth: u8,
    nested: Vec<String>,
    provided: &mut std::collections::HashSet<String>,
    needs: &mut Vec<(String, String)>,
) {
    if depth >= 3 {
        return;
    }
    for path in nested {
        let bytes = {
            let Ok(file) = archive.by_name(path.trim_start_matches('/')) else { continue };
            let mut buffer = Vec::new();
            if file.take(64 * 1024 * 1024).read_to_end(&mut buffer).is_err() { continue; }
            buffer
        };
        if let Ok(mut inner) = zip::ZipArchive::new(std::io::Cursor::new(bytes)) {
            scan_mod_archive(&mut inner, depth + 1, None, provided, needs);
        }
    }
}

/// Mods that other (enabled) mods declare as required but that nothing in
/// the folder provides. Modrinth's own metadata misses these sometimes, which
/// is exactly why the marketplace's dependency step can come up short.
#[tauri::command]
pub async fn find_missing_mod_dependencies(app: AppHandle, name: String) -> Result<Vec<MissingDependency>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = instance_path(&app, &name)?.join("mods");
        let Ok(read) = fs::read_dir(&dir) else { return Ok(Vec::new()) };
        let mut provided: std::collections::HashSet<String> = ["minecraft", "java", "fabricloader", "fabric-loader", "quilt_loader", "quilt-loader"].iter().map(|s| s.to_string()).collect();
        let mut needs: Vec<(String, String)> = Vec::new();
        for entry in read.filter_map(Result::ok) {
            let path = entry.path();
            let Some(filename) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else { continue };
            if !filename.to_lowercase().ends_with(".jar") {
                continue; // skips ".jar.disabled" and everything that isn't a jar
            }
            let Ok(file) = fs::File::open(&path) else { continue };
            let Ok(mut archive) = zip::ZipArchive::new(file) else { continue };
            scan_mod_archive(&mut archive, 0, Some(&filename), &mut provided, &mut needs);
        }
        let mut grouped: std::collections::BTreeMap<String, Vec<String>> = std::collections::BTreeMap::new();
        for (id, who) in needs {
            if provided.contains(&id) {
                continue;
            }
            let list = grouped.entry(id).or_default();
            if !list.contains(&who) {
                list.push(who);
            }
        }
        Ok(grouped.into_iter().map(|(mod_id, required_by)| MissingDependency { mod_id, required_by }).collect())
    })
    .await
    .map_err(|error| error.to_string())?
}
