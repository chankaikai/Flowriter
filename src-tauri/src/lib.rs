//! Tauri 外殼。每個 command 對應 Electron 的一條 IPC（名稱把 `:` 換成 `_`，例如 `file:read` → `file_read`），
//! 真正的邏輯都在 `flowriter-core`，這裡只做參數轉換與對話框。

use flowriter_core as core;
use serde::{Deserialize, Serialize};
use tauri::Manager;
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

// ---------- 版本快照（history:*） ----------

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct HistOptsDto {
    keep: Option<i64>,
    overwrite: Option<bool>,
    retain_days: Option<i64>,
}
#[derive(Serialize)]
struct HistoryItem {
    ts: u64,
    size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    tag: Option<String>,
}
#[derive(Serialize)]
struct HistoryText {
    ts: u64,
    md: String,
}
#[derive(Serialize)]
struct HistoryIndexItem {
    key: String,
    name: String,
    ts: u64,
    size: u64,
}

type Hist<'a> = tauri::State<'a, core::History>;

/// true / false / "full"（與 Electron 版相同）
#[tauri::command]
fn history_save(h: Hist, path: String, content: String, opts: Option<HistOptsDto>) -> serde_json::Value {
    let o = opts.unwrap_or_default();
    let o = core::HistOpts { keep: o.keep, overwrite: o.overwrite.unwrap_or(false), retain_days: o.retain_days };
    match h.save(&path, &content, &o) {
        core::SaveResult::Saved => true.into(),
        core::SaveResult::Full => "full".into(),
        _ => false.into(),
    }
}
#[tauri::command]
fn history_delete(h: Hist, path: String, tss: Vec<f64>) -> usize {
    h.delete(&path, &tss)
}
#[tauri::command]
fn history_clear(h: Hist, path: String) -> usize {
    h.clear(&path)
}
#[tauri::command]
fn history_dismissed(h: Hist, path: String) -> Vec<String> {
    h.dismissed(&path)
}
#[tauri::command]
fn history_dismiss(h: Hist, path: String, keys: Vec<String>) -> bool {
    h.dismiss(&path, &keys)
}
#[tauri::command]
fn history_milestone(h: Hist, path: String, content: String, tag: String) -> bool {
    h.milestone(&path, &content, &tag)
}
#[tauri::command]
fn history_list(h: Hist, path: String) -> Vec<HistoryItem> {
    h.list(&path).into_iter().map(|i| HistoryItem { ts: i.ts, size: i.size, tag: i.tag }).collect()
}
#[tauri::command]
fn history_read(h: Hist, path: String, ts: f64) -> Option<String> {
    h.read(&path, ts)
}
#[tauri::command(rename_all = "camelCase")]
fn history_read_all(h: Hist, path: String, limit: usize) -> Vec<HistoryText> {
    h.read_all(&path, limit).into_iter().map(|(ts, md)| HistoryText { ts, md }).collect()
}
#[tauri::command]
fn history_index(h: Hist) -> Vec<HistoryIndexItem> {
    h.index().into_iter().map(|i| HistoryIndexItem { key: i.key, name: i.name, ts: i.ts, size: i.size }).collect()
}
#[tauri::command]
fn history_read_key(h: Hist, key: String, ts: f64) -> Option<String> {
    h.read_key(&key, ts)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            // 資料根目錄：預設是 Tauri 的 app data 資料夾。要與 Electron 版共用快照，
            // 可設環境變數 FLOWRITER_DATA_DIR 指到 Electron 的 userData（%APPDATA%\\Flowiter）。
            let root = std::env::var_os("FLOWRITER_DATA_DIR")
                .map(std::path::PathBuf::from)
                .unwrap_or_else(|| app.path().app_data_dir().expect("app data dir"));
            app.manage(core::History::new(root));
            Ok(())
        })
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
            history_save,
            history_delete,
            history_clear,
            history_dismissed,
            history_dismiss,
            history_milestone,
            history_list,
            history_read,
            history_read_all,
            history_index,
            history_read_key,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Flowriter");
}
