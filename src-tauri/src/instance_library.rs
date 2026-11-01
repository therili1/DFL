// Worlds and screenshots across instances: the rich listings the Home page
// and the instance page share, plus the actions on them (backup, delete,
// thumbnails, open in the file manager).

use serde::Serialize;
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    time::UNIX_EPOCH,
};
use tauri::AppHandle;

use crate::instances_dir;

fn millis(time: std::io::Result<std::time::SystemTime>) -> i64 {
    time.ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn dir_size(path: &Path) -> u64 {
    let Ok(read) = fs::read_dir(path) else { return 0 };
    read.filter_map(Result::ok)
        .map(|entry| match entry.metadata() {
            Ok(meta) if meta.is_dir() => dir_size(&entry.path()),
            Ok(meta) => meta.len(),
            Err(_) => 0,
        })
        .sum()
}

/// A path coming from the frontend must live inside the instances folder.
fn inside_instances(app: &AppHandle, path: &str) -> Result<PathBuf, String> {
    let root = instances_dir(app)?.canonicalize().map_err(|e| e.to_string())?;
    let target = PathBuf::from(path).canonicalize().map_err(|_| "That file or folder no longer exists.".to_string())?;
    if !target.starts_with(&root) {
        return Err("Path is outside the launcher's instances folder.".into());
    }
    Ok(target)
}

fn plain_name(value: &str) -> Result<&str, String> {
    if value.is_empty() || value.contains('/') || value.contains('\\') || value == "." || value == ".." {
        return Err("Invalid name.".into());
    }
    Ok(value)
}

// ── worlds ────────────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorldInfo {
    instance_name: String,
    world_name: String,
    path: String,
    /// icon.png inside the world folder, if the world has one.
    icon: Option<String>,
    /// Unix milliseconds of the last save (level.dat), 0 if unknown.
    last_played: i64,
    size: u64,
}

fn collect_instance_dirs(app: &AppHandle, only: &Option<String>) -> Result<Vec<(String, PathBuf)>, String> {
    let root = instances_dir(app)?;
    let mut result = Vec::new();
    let Ok(read) = fs::read_dir(&root) else { return Ok(result) };
    for entry in read.filter_map(Result::ok) {
        let path = entry.path();
        if !path.is_dir() { continue; }
        let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else { continue };
        if only.as_ref().map_or(true, |wanted| *wanted == name) {
            result.push((name, path));
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn list_worlds(app: AppHandle, instance: Option<String>) -> Result<Vec<WorldInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut worlds = Vec::new();
        for (instance_name, dir) in collect_instance_dirs(&app, &instance)? {
            let Ok(read) = fs::read_dir(dir.join("saves")) else { continue };
            for entry in read.filter_map(Result::ok) {
                let path = entry.path();
                if !path.is_dir() { continue; }
                let Some(world_name) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else { continue };
                let level = path.join("level.dat");
                let last_played = fs::metadata(&level).map(|m| millis(m.modified())).unwrap_or_else(|_| millis(fs::metadata(&path).and_then(|m| m.modified())));
                let icon = path.join("icon.png");
                worlds.push(WorldInfo {
                    instance_name: instance_name.clone(),
                    world_name,
                    path: path.to_string_lossy().into_owned(),
                    icon: icon.is_file().then(|| icon.to_string_lossy().into_owned()),
                    last_played,
                    size: dir_size(&path),
                });
            }
        }
        worlds.sort_by(|a, b| b.last_played.cmp(&a.last_played));
        Ok(worlds)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn add_dir_to_zip(
    writer: &mut zip::ZipWriter<fs::File>,
    base: &Path,
    dir: &Path,
    options: zip::write::SimpleFileOptions,
) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())?.filter_map(Result::ok) {
        let path = entry.path();
        let relative = path.strip_prefix(base).map_err(|e| e.to_string())?.to_string_lossy().replace('\\', "/");
        if path.is_dir() {
            writer.add_directory(format!("{relative}/"), options).map_err(|e| e.to_string())?;
            add_dir_to_zip(writer, base, &path, options)?;
        } else {
            // A file that vanishes or is locked mid-backup shouldn't abort everything.
            let Ok(mut file) = fs::File::open(&path) else { continue };
            writer.start_file(relative, options).map_err(|e| e.to_string())?;
            std::io::copy(&mut file, writer).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Zips a world into <instance>/backups/. Returns the zip's path.
#[tauri::command]
pub async fn backup_world(app: AppHandle, instance: String, world: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let instance = plain_name(&instance)?.to_string();
        let world = plain_name(&world)?.to_string();
        let instance_dir = instances_dir(&app)?.join(&instance);
        let world_dir = instance_dir.join("saves").join(&world);
        if !world_dir.is_dir() {
            return Err("World folder not found.".to_string());
        }
        let backups = instance_dir.join("backups");
        fs::create_dir_all(&backups).map_err(|e| e.to_string())?;
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
        let target = backups.join(format!("{world}-{stamp}.zip"));
        let file = fs::File::create(&target).map_err(|e| e.to_string())?;
        let mut writer = zip::ZipWriter::new(file);
        let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        // Keep the world folder as the top-level entry so it restores cleanly.
        let parent = world_dir.parent().unwrap_or(&world_dir).to_path_buf();
        writer.add_directory(format!("{world}/"), options).map_err(|e| e.to_string())?;
        add_dir_to_zip(&mut writer, &parent, &world_dir, options)?;
        writer.finish().map_err(|e| e.to_string())?;
        Ok(target.to_string_lossy().into_owned())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn delete_world(app: AppHandle, instance: String, world: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let instance = plain_name(&instance)?.to_string();
        let world = plain_name(&world)?.to_string();
        let world_dir = instances_dir(&app)?.join(&instance).join("saves").join(&world);
        if !world_dir.is_dir() {
            return Err("World folder not found.".to_string());
        }
        fs::remove_dir_all(&world_dir).map_err(|e| e.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

// ── screenshots ───────────────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShotInfo {
    instance_name: String,
    filename: String,
    path: String,
    /// Unix milliseconds of the last modification.
    modified: i64,
    size: u64,
}

#[tauri::command]
pub async fn list_screenshots(app: AppHandle, instance: Option<String>) -> Result<Vec<ShotInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut shots = Vec::new();
        for (instance_name, dir) in collect_instance_dirs(&app, &instance)? {
            let Ok(read) = fs::read_dir(dir.join("screenshots")) else { continue };
            for entry in read.filter_map(Result::ok) {
                let path = entry.path();
                if !path.is_file() { continue; }
                let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
                if !["png", "jpg", "jpeg", "webp"].contains(&ext.as_str()) { continue; }
                let Some(filename) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else { continue };
                let meta = entry.metadata().ok();
                shots.push(ShotInfo {
                    instance_name: instance_name.clone(),
                    filename,
                    path: path.to_string_lossy().into_owned(),
                    modified: meta.as_ref().map(|m| millis(m.modified())).unwrap_or(0),
                    size: meta.map(|m| m.len()).unwrap_or(0),
                });
            }
        }
        shots.sort_by(|a, b| b.modified.cmp(&a.modified));
        Ok(shots)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// A small JPEG copy of a screenshot, cached next to it in screenshots/.thumbs.
/// Full-size 4K PNGs in a grid are what made the old list slow.
#[tauri::command]
pub async fn screenshot_thumbnail(app: AppHandle, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let source = inside_instances(&app, &path)?;
        let modified = fs::metadata(&source).map(|m| millis(m.modified())).unwrap_or(0);
        let stem = source.file_stem().and_then(|s| s.to_str()).unwrap_or("shot");
        let folder = source.parent().ok_or("Bad path")?.join(".thumbs");
        fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let thumb = folder.join(format!("{stem}.{modified}.jpg"));
        if thumb.is_file() {
            return Ok(thumb.to_string_lossy().into_owned());
        }
        let image = image::open(&source).map_err(|e| e.to_string())?;
        image
            .thumbnail(480, 270)
            .to_rgb8()
            .save_with_format(&thumb, image::ImageFormat::Jpeg)
            .map_err(|e| e.to_string())?;
        Ok(thumb.to_string_lossy().into_owned())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn delete_screenshot(app: AppHandle, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = inside_instances(&app, &path)?;
        if target.parent().and_then(|p| p.file_name()).and_then(|n| n.to_str()) != Some("screenshots") {
            return Err("That is not a screenshot.".to_string());
        }
        fs::remove_file(&target).map_err(|e| e.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

// ── open in the file manager ──────────────────────────────────────────────

/// Opens a folder (or reveals a file's folder) inside the instances folder.
#[tauri::command]
pub async fn open_in_file_manager(app: AppHandle, path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = inside_instances(&app, &path)?;
        let folder = if target.is_dir() { target } else { target.parent().map(Path::to_path_buf).ok_or("Bad path")? };
        let mut command;
        #[cfg(target_os = "windows")]
        { command = Command::new("explorer"); }
        #[cfg(target_os = "macos")]
        { command = Command::new("open"); }
        #[cfg(all(unix, not(target_os = "macos")))]
        { command = Command::new("xdg-open"); }
        command.arg(&folder).spawn().map_err(|e| e.to_string())?;
        let _ = std::io::stdout().flush();
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}
