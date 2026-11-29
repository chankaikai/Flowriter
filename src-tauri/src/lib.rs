//! Tauri 外殼。每個 command 對應 Electron 的一條 IPC（名稱把 `:` 換成 `_`，例如 `file:read` → `file_read`），
//! 真正的邏輯都在 `flowriter-core`，這裡只做參數轉換與對話框。

use flowriter_core as core;
use serde::Serialize;
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
struct FileResult {
    path: String,
    content: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntry {
    name: String,
    path: String,
    is_dir: bool,
}
#[derive(Serialize)]
struct FileListItem {
    name: String,
    path: String,
    rel: String,
}
#[derive(Serialize)]
struct SearchHit {
    path: String,
    name: String,
    line: usize,
    text: String,
}

impl From<core::FileResult> for FileResult {
    fn from(r: core::FileResult) -> Self {
        Self { path: r.path, content: r.content }
    }
}

#[tauri::command]
async fn file_open(app: tauri::AppHandle) -> Option<FileResult> {
    let p = app
        .dialog()
        .file()
        .add_filter("Markdown", &["md", "markdown", "mdown", "txt"])
        .blocking_pick_file()?
        .into_path()
        .ok()?;
    core::read_file(&p.to_string_lossy())
        .map(Into::into)
}

#[tauri::command]
fn file_read(path: String) -> Option<FileResult> {
    core::read_file(&path).map(Into::into)
}

#[tauri::command]
fn file_save(path: String, content: String) -> bool {
    core::save_file(&path, &content)
}

#[tauri::command(rename_all = "camelCase")]
async fn file_save_as(app: tauri::AppHandle, suggested: String, content: String) -> Option<String> {
    let p = app
        .dialog()
        .file()
        .set_file_name(&suggested)
        .add_filter("Markdown", &["md"])
        .blocking_save_file()?
        .into_path()
        .ok()?;
    let s = p.to_string_lossy().into_owned();
    core::save_file(&s, &content).then_some(s)
}

#[tauri::command]
async fn folder_open(app: tauri::AppHandle) -> Option<String> {
    let p = app.dialog().file().blocking_pick_folder()?.into_path().ok()?;
    Some(p.to_string_lossy().into_owned())
}

#[tauri::command]
fn dir_read(path: String) -> Vec<DirEntry> {
    core::read_dir(&path)
        .into_iter()
        .map(|e| DirEntry { name: e.name, path: e.path, is_dir: e.is_dir })
        .collect()
}

#[tauri::command]
fn file_stat(path: String) -> Option<f64> {
    core::stat_mtime_ms(&path)
}

#[tauri::command]
fn file_create(dir: String, name: String) -> Option<String> {
    core::create_file(&dir, &name)
}

#[tauri::command(rename_all = "camelCase")]
fn path_rename(path: String, new_name: String) -> Option<String> {
    core::rename_path(&path, &new_name)
}

#[tauri::command]
fn path_trash(path: String) -> bool {
    trash::delete(&path).is_ok()
}

#[tauri::command]
fn folder_list_all(root: String) -> Vec<FileListItem> {
    core::list_all(&root)
        .into_iter()
        .map(|i| FileListItem { name: i.name, path: i.path, rel: i.rel })
        .collect()
}

#[tauri::command]
fn folder_search(root: String, query: String) -> Vec<SearchHit> {
    core::search_folder(&root, &query)
        .into_iter()
        .map(|h| SearchHit { path: h.path, name: h.name, line: h.line, text: h.text })
        .collect()
}

#[tauri::command(rename_all = "camelCase")]
fn image_save(doc_path: String, file_name: String, data: Vec<u8>) -> Option<String> {
    core::save_image(&doc_path, &file_name, &data)
}

#[tauri::command]
fn file_data_url(path: String) -> Option<String> {
    core::data_url(&path)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            file_open,
            file_read,
            file_save,
            file_save_as,
            folder_open,
            dir_read,
            file_stat,
            file_create,
            path_rename,
            path_trash,
            folder_list_all,
            folder_search,
            image_save,
            file_data_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Flowriter");
}
