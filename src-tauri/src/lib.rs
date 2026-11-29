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

// ---------- 時間膠囊 / 加密抽屜 / sidecar（notes・refs・locks） ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CapsuleMeta {
    id: String,
    title: String,
    created_at: f64,
    unlock_at: f64,
}

/// `{ok:false}`、`{ok:false,unlockAt}` 或 `{ok:true,title,text}`
#[tauri::command]
fn capsule_create(c: tauri::State<core::Capsules>, title: String, text: String, unlock_at: f64) -> Option<String> {
    c.create(&title, &text, unlock_at)
}
#[tauri::command]
fn capsule_list(c: tauri::State<core::Capsules>) -> Vec<CapsuleMeta> {
    c.list().into_iter().map(|m| CapsuleMeta { id: m.id, title: m.title, created_at: m.created_at, unlock_at: m.unlock_at }).collect()
}
#[tauri::command]
fn capsule_open(c: tauri::State<core::Capsules>, id: String) -> serde_json::Value {
    match c.open(&id) {
        core::CapsuleOpen::Locked(t) => serde_json::json!({ "ok": false, "unlockAt": t }),
        core::CapsuleOpen::Opened { title, text } => serde_json::json!({ "ok": true, "title": title, "text": text }),
        core::CapsuleOpen::Failed => serde_json::json!({ "ok": false }),
    }
}
#[tauri::command]
fn capsule_delete(c: tauri::State<core::Capsules>, id: String) -> bool {
    c.delete(&id)
}

#[tauri::command]
fn drawer_read(d: tauri::State<core::Drawer>) -> Option<String> {
    d.read()
}
#[tauri::command]
fn drawer_write(d: tauri::State<core::Drawer>, blob: String) -> bool {
    d.write(&blob)
}

/// AES-256-GCM，格式與 Electron 版相同：iv(12) | tag(16) | 密文
struct Gcm(aes_gcm::Aes256Gcm);

impl core::Aead for Gcm {
    fn seal(&self, plain: &[u8]) -> Vec<u8> {
        use aes_gcm::aead::{AeadInPlace, OsRng};
        use aes_gcm::AeadCore;
        let nonce = aes_gcm::Aes256Gcm::generate_nonce(&mut OsRng);
        let mut buf = plain.to_vec();
        let tag = self.0.encrypt_in_place_detached(&nonce, b"", &mut buf).expect("encrypt");
        let mut out = nonce.to_vec();
        out.extend_from_slice(&tag);
        out.extend_from_slice(&buf);
        out
    }
    fn open(&self, raw: &[u8]) -> Option<Vec<u8>> {
        use aes_gcm::aead::{generic_array::GenericArray, AeadInPlace};
        let (iv, rest) = raw.split_at(12);
        let (tag, ct) = rest.split_at(16);
        let mut buf = ct.to_vec();
        self.0.decrypt_in_place_detached(GenericArray::from_slice(iv), b"", &mut buf, GenericArray::from_slice(tag)).ok()?;
        Some(buf)
    }
}

fn sidecar_read(c: &Gcm, doc: &str, name: &str) -> String {
    core::read_sidecar(&core::sidecar_file(doc, name), c)
}

fn sidecar_write(c: &Gcm, doc: &str, name: &str, json: &str) -> bool {
    let Some(limit) = core::sidecar_limit(name) else { return false };
    if json.chars().count() > limit {
        return false;
    }
    let file = core::sidecar_file(doc, name);
    match core::write_sidecar(&file, json, c) {
        Some(fresh) => {
            #[cfg(windows)]
            if fresh {
                // 新建的 .inkwell 資料夾在 Windows 上設為隱藏
                if let Some(dir) = std::path::Path::new(&file).parent() {
                    let _ = std::process::Command::new("attrib").arg("+h").arg(dir).spawn();
                }
            }
            let _ = fresh;
            true
        }
        None => false,
    }
}

#[tauri::command(rename_all = "camelCase")]
fn notes_read(c: tauri::State<Gcm>, doc_path: String) -> String {
    sidecar_read(&c, &doc_path, "notes")
}
#[tauri::command(rename_all = "camelCase")]
fn notes_write(c: tauri::State<Gcm>, doc_path: String, json: String) -> bool {
    sidecar_write(&c, &doc_path, "notes", &json)
}
#[tauri::command(rename_all = "camelCase")]
fn refs_read(c: tauri::State<Gcm>, doc_path: String) -> String {
    sidecar_read(&c, &doc_path, "refs")
}
#[tauri::command(rename_all = "camelCase")]
fn refs_write(c: tauri::State<Gcm>, doc_path: String, json: String) -> bool {
    sidecar_write(&c, &doc_path, "refs", &json)
}
#[tauri::command(rename_all = "camelCase")]
fn voice_read(c: tauri::State<Gcm>, doc_path: String) -> String {
    sidecar_read(&c, &doc_path, "voice")
}
#[tauri::command(rename_all = "camelCase")]
fn voice_write(c: tauri::State<Gcm>, doc_path: String, json: String) -> bool {
    sidecar_write(&c, &doc_path, "voice", &json)
}
#[tauri::command(rename_all = "camelCase")]
fn voice_save(doc_path: String, id: String, data: Vec<u8>) -> bool {
    core::voice_save(&doc_path, &id, &data)
}
#[tauri::command(rename_all = "camelCase")]
fn voice_load(doc_path: String, id: String) -> Option<Vec<u8>> {
    core::voice_load(&doc_path, &id)
}
#[tauri::command(rename_all = "camelCase")]
fn voice_delete(doc_path: String, id: String) -> bool {
    core::voice_delete(&doc_path, &id)
}

#[tauri::command(rename_all = "camelCase")]
fn locks_read(c: tauri::State<Gcm>, doc_path: String) -> String {
    sidecar_read(&c, &doc_path, "locks")
}
#[tauri::command(rename_all = "camelCase")]
fn locks_write(c: tauri::State<Gcm>, doc_path: String, json: String) -> bool {
    sidecar_write(&c, &doc_path, "locks", &json)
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
            // sidecar 金鑰：第一次使用時產生的隨機 32 位元組，存在資料根目錄的 sidecar.key（與 Electron 版同名同格式）
            let key = core::store::load_or_create_key(&root.join("sidecar.key").to_string_lossy(), &|| {
                use aes_gcm::aead::OsRng;
                use aes_gcm::KeyInit;
                aes_gcm::Aes256Gcm::generate_key(OsRng).into()
            })
            .expect("sidecar key");
            app.manage(Gcm(<aes_gcm::Aes256Gcm as aes_gcm::KeyInit>::new(aes_gcm::aead::generic_array::GenericArray::from_slice(&key))));
            app.manage(core::Capsules::new(&root));
            app.manage(core::Drawer::new(&root));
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
            capsule_create,
            capsule_list,
            capsule_open,
            capsule_delete,
            drawer_read,
            drawer_write,
            notes_read,
            notes_write,
            refs_read,
            refs_write,
            locks_read,
            locks_write,
            voice_read,
            voice_write,
            voice_save,
            voice_load,
            voice_delete,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Flowriter");
}
