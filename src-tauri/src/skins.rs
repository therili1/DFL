// Real Mojang skin management: uploading a .png actually PUTs it to
// api.minecraftservices.com so everyone else sees it too (not just a
// locally-displayed avatar path, which is all browse_skin_file ever did).
//
// Mojang's account only ever holds ONE active skin -- there's no
// server-side "library" of skins to switch between, unlike the official
// launcher's skins screen. So the "library" grid (like the official
// launcher's) is purely local: we keep our own copies of PNGs the user
// has uploaded before, in launcher-data/skins/, and "wearing" one from
// the library just re-uploads that same file as the active skin.
use crate::{data_root, Account};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::AppHandle;

fn client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::new()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McSkin {
    pub id: String,
    pub state: String,
    pub url: String,
    pub variant: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McProfile {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub skins: Vec<McSkin>,
}

/// Freshest access token for this account. Accounts store whatever token
/// they last logged in/refreshed with -- the frontend already keeps that
/// current (accountStore.loadAccounts refreshes Microsoft/Ely.by accounts
/// up front), so this just reads it rather than refreshing again here.
fn require_token(account: &Account) -> Result<String, String> {
    account.access_token.clone().ok_or_else(|| "Цей акаунт не має токена Minecraft (увійди через Microsoft заново).".to_string())
}

/// GET the account's live Mojang profile -- used to show the actual
/// currently-active skin (the "Поточний" preview), not just whatever we
/// last remembered locally.
#[tauri::command]
pub async fn mc_profile_get(account: Account) -> Result<McProfile, String> {
    tauri::async_runtime::spawn_blocking(move || mc_profile_get_impl(&account))
        .await
        .map_err(|error| error.to_string())?
}

fn mc_profile_get_impl(account: &Account) -> Result<McProfile, String> {
    let token = require_token(account)?;
    let response = client()
        .get("https://api.minecraftservices.com/minecraft/profile")
        .bearer_auth(&token)
        .send()
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().unwrap_or_default();
        return Err(format!("Не вдалося отримати профіль Minecraft (код {status}): {body}"));
    }
    response.json().map_err(|e| e.to_string())
}

/// Uploads a local .png as the account's new active skin on Mojang's
/// servers -- this is the real thing: every other player (and the
/// official launcher) sees it, not just this app.
#[tauri::command]
pub async fn mc_skin_upload(account: Account, file_path: String, variant: String) -> Result<McProfile, String> {
    tauri::async_runtime::spawn_blocking(move || mc_skin_upload_impl(&account, &file_path, &variant))
        .await
        .map_err(|error| error.to_string())?
}

fn mc_skin_upload_impl(account: &Account, file_path: &str, variant: &str) -> Result<McProfile, String> {
    let token = require_token(account)?;
    let bytes = fs::read(file_path).map_err(|e| format!("Не вдалося прочитати файл скіна: {e}"))?;
    let variant = if variant == "slim" { "slim" } else { "classic" };
    let part = reqwest::blocking::multipart::Part::bytes(bytes)
        .file_name("skin.png")
        .mime_str("image/png")
        .map_err(|e| e.to_string())?;
    let form = reqwest::blocking::multipart::Form::new()
        .text("variant", variant.to_string())
        .part("file", part);
    let response = client()
        .post("https://api.minecraftservices.com/minecraft/profile/skins")
        .bearer_auth(&token)
        .multipart(form)
        .send()
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().unwrap_or_default();
        return Err(format!("Mojang відхилив скін (код {status}): {body}"));
    }
    response.json().map_err(|e| e.to_string())
}

/// Resets the account back to its default Steve/Alex skin.
#[tauri::command]
pub async fn mc_skin_reset(account: Account) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || mc_skin_reset_impl(&account))
        .await
        .map_err(|error| error.to_string())?
}

fn mc_skin_reset_impl(account: &Account) -> Result<(), String> {
    let token = require_token(account)?;
    let response = client()
        .delete("https://api.minecraftservices.com/minecraft/profile/skins/active")
        .bearer_auth(&token)
        .send()
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() && response.status().as_u16() != 204 {
        let status = response.status();
        let body = response.text().unwrap_or_default();
        return Err(format!("Не вдалося скинути скін (код {status}): {body}"));
    }
    Ok(())
}

// ---------------------------------------------------------------------
// Local library -- our own record of skins the user has uploaded before,
// so they can be re-worn with one click like in the official launcher's
// "Бібліотека" grid. Lives entirely on this machine; Mojang has no idea
// it exists.
// ---------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkinLibraryEntry {
    pub id: String,
    pub name: String,
    pub variant: String,
    pub file_path: String,
    pub created_at: String,
}

fn library_dir(app: &AppHandle) -> Result<PathBuf, String> {
    data_root(app).map(|p| p.join("launcher-data").join("skins"))
}

fn library_index_file(app: &AppHandle) -> Result<PathBuf, String> {
    library_dir(app).map(|p| p.join("library.json"))
}

fn read_library(app: &AppHandle) -> Result<Vec<SkinLibraryEntry>, String> {
    let file = library_index_file(app)?;
    let Ok(raw) = fs::read_to_string(&file) else { return Ok(Vec::new()); };
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

fn write_library(app: &AppHandle, entries: &[SkinLibraryEntry]) -> Result<(), String> {
    let dir = library_dir(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = library_index_file(app)?;
    let json = serde_json::to_string_pretty(entries).map_err(|e| e.to_string())?;
    fs::write(file, json).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn skins_library_list(app: AppHandle) -> Result<Vec<SkinLibraryEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || read_library(&app))
        .await
        .map_err(|error| error.to_string())?
}

/// Copies a picked .png into the library folder (so it survives even if
/// the user moves/deletes the original file) and records it. Doesn't
/// touch Mojang -- call mc_skin_upload separately to actually wear it.
#[tauri::command]
pub async fn skins_library_add(app: AppHandle, source_path: String, name: String, variant: String) -> Result<SkinLibraryEntry, String> {
    tauri::async_runtime::spawn_blocking(move || skins_library_add_impl(&app, &source_path, &name, &variant))
        .await
        .map_err(|error| error.to_string())?
}

fn skins_library_add_impl(app: &AppHandle, source_path: &str, name: &str, variant: &str) -> Result<SkinLibraryEntry, String> {
    let dir = library_dir(app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let id = uuid_v4();
    let dest = dir.join(format!("{id}.png"));
    fs::copy(source_path, &dest).map_err(|e| format!("Не вдалося скопіювати файл скіна: {e}"))?;
    let entry = SkinLibraryEntry {
        id,
        name: if name.trim().is_empty() { "Без назви".to_string() } else { name.trim().to_string() },
        variant: if variant == "slim" { "slim".to_string() } else { "classic".to_string() },
        file_path: dest.to_string_lossy().into_owned(),
        created_at: chrono::Utc::now().to_rfc3339(),
    };
    let mut entries = read_library(app)?;
    entries.push(entry.clone());
    write_library(app, &entries)?;
    Ok(entry)
}

#[tauri::command]
pub async fn skins_library_remove(app: AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || skins_library_remove_impl(&app, &id))
        .await
        .map_err(|error| error.to_string())?
}

fn skins_library_remove_impl(app: &AppHandle, id: &str) -> Result<(), String> {
    let mut entries = read_library(app)?;
    if let Some(entry) = entries.iter().find(|e| e.id == id) {
        let _ = fs::remove_file(&entry.file_path);
    }
    entries.retain(|e| e.id != id);
    write_library(app, &entries)
}

fn uuid_v4() -> String {
    // Avoids pulling in the `uuid` crate for one call site -- good enough
    // for a locally-generated filename/id that never needs to be a real
    // RFC4122 UUID or collide-proof across machines.
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    format!("skin-{nanos:x}")
}
