//! Tauri 外殼。每個 command 對應 Electron 的一條 IPC（名稱把 `:` 換成 `_`，例如 `file:read` → `file_read`），
//! 真正的邏輯都在 `flowriter-core`，這裡只做參數轉換與對話框。

mod i18n;
mod merge;
mod playlist_import;
mod icons;
mod export_render;
mod sheet_io;
mod sql_query;
mod native_rules;
mod native_run;
mod toolchain;
use flowriter_core as core;
use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};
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

#[tauri::command]
fn file_create_bundle(dir: String, name: String) -> Option<String> {
    core::create_bundle(&dir, &name)
}

#[tauri::command]
fn folder_create(dir: String, name: String) -> Option<String> {
    core::create_folder(&dir, &name)
}

#[tauri::command(rename_all = "camelCase")]
fn path_rename(path: String, new_name: String) -> Option<String> {
    core::rename_smart(&path, &new_name)
}

/// 永久刪除（資料夾連同裡面全部、資料夾式文件連同整個資料夾）
#[tauri::command]
fn path_remove(path: String) -> bool {
    core::remove_forever(&path)
}

#[tauri::command(rename_all = "camelCase")]
fn path_move(path: String, dest_dir: String) -> Option<String> {
    core::move_into(&path, &dest_dir)
}

#[tauri::command(rename_all = "camelCase")]
fn path_copy(path: String, dest_dir: String) -> Option<String> {
    core::copy_into(&path, &dest_dir)
}

/// 合併多份文件到 `dir` 底下的新資料夾式文件；資料（標注、引用、語音等）一併併入 resource
#[tauri::command]
fn docs_merge(c: tauri::State<Gcm>, dir: String, name: String, paths: Vec<String>) -> Option<String> {
    if paths.len() < 2 {
        return None;
    }
    let md = core::create_bundle(&dir, &name)?;
    let root = std::path::Path::new(&md).parent()?.to_path_buf();
    let pic = root.join("resource").join("pic");
    let mut text = String::new();
    // prior[i]＝第 i 份來源之前已經併入的正文，用來換算「第幾次出現」
    let mut prior: Vec<String> = vec![];
    for (i, p) in paths.iter().enumerate() {
        prior.push(text.clone());
        let body = std::fs::read_to_string(p).unwrap_or_default();
        let doc_dir = std::path::Path::new(p).parent()?;
        let body = merge::rewrite_links(&body, doc_dir, &pic, i);
        if !text.is_empty() {
            text.push_str("\n\n");
        }
        text.push_str(body.trim_end());
    }
    text.push('\n');
    std::fs::write(&md, text).ok()?;
    // 便條、鎖定、參考資料、語音便籤的錨點都是文字（引文／段落），不是位置；
    // 把每份來源自己的條目改掛到新文件的檔名底下，錨點就會跟著正文一起對上
    let new_name = std::path::Path::new(&md).file_name()?.to_string_lossy().into_owned();
    let mut voice_ids: Vec<String> = vec![];
    for name in ["notes", "locks", "refs", "voice"] {
        let mut acc: Vec<serde_json::Value> = vec![];
        for (i, p) in paths.iter().enumerate() {
            let raw = sidecar_read(&c, p, name);
            let fname = std::path::Path::new(p).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            let mut items = merge::entries_of(&raw, &fname);
            match name {
                "notes" => merge::shift_occ(&mut items, &prior[i], false),
                "voice" => merge::shift_occ(&mut items, &prior[i], true),
                _ => {}
            }
            merge::push_unique(&mut acc, items);
        }
        if name == "voice" {
            voice_ids = acc.iter().filter_map(|v| v.get("id").and_then(|i| i.as_str()).map(String::from)).collect();
        }
        if !acc.is_empty() {
            sidecar_write(&c, &md, name, &merge::sidecar_for(&new_name, acc));
        }
    }
    // 只複製這次合併帶進來的語音便籤的音檔（不把同資料夾其他文件的音檔帶進來）
    let audio = root.join("resource").join("audio");
    for id in voice_ids.iter().filter(|i| core::ok_voice_id(i)) {
        for p in &paths {
            for d in merge::audio_dirs(p) {
                let from = d.join(format!("{id}.webm"));
                if from.is_file() {
                    let _ = std::fs::create_dir_all(&audio);
                    let to = audio.join(format!("{id}.webm"));
                    if !to.exists() {
                        let _ = std::fs::copy(&from, to);
                    }
                    break;
                }
            }
        }
    }
    Some(md)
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

#[derive(serde::Serialize)]
struct AskHit {
    path: String,
    name: String,
    heading: String,
    line: usize,
    score: f64,
    text: String,
    terms: Vec<String>,
}

/* ------------------------------ 區域網路協作（不經雲端） ------------------------------ */

#[derive(Default)]
struct Collab(std::sync::Mutex<Option<core::collab::Session>>);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CollabInfo {
    host: bool,
    ip: String,
    port: u16,
    code: String,
}

fn collab_callback(app: tauri::AppHandle, label: String) -> core::collab::Callback {
    std::sync::Arc::new(move |ev| {
        use core::collab::Event;
        let payload = match ev {
            Event::Doc { version, md, by, conflicts } => serde_json::json!({ "t": "doc", "version": version, "md": md, "by": by, "conflicts": conflicts }),
            Event::Peers(p) => serde_json::json!({ "t": "peers", "peers": p.into_iter().map(|x| serde_json::json!({ "id": x.id, "name": x.name, "block": x.block })).collect::<Vec<_>>() }),
            Event::Me(id) => serde_json::json!({ "t": "me", "id": id }),
            Event::Closed(why) => serde_json::json!({ "t": "closed", "why": why }),
        };
        let _ = app.emit_to(label.as_str(), "collab:event", payload);
    })
}

/// 開始主持：回傳本機位址與配對碼，給別人輸入
#[tauri::command]
fn collab_host(window: tauri::Window, state: tauri::State<Collab>, name: String, md: String) -> Result<CollabInfo, String> {
    let mut g = state.0.lock().unwrap();
    if let Some(old) = g.take() {
        old.stop();
    }
    let cb = collab_callback(window.app_handle().clone(), window.label().to_string());
    // 先試固定的 7878（好記、好放行防火牆），被佔用才改用系統挑的埠
    let sess = core::collab::Session::host(&name, core::collab::DEFAULT_PORT, &md, cb.clone()).or_else(|_| core::collab::Session::host(&name, 0, &md, cb))?;
    let info = CollabInfo { host: true, ip: core::collab::local_ip(), port: sess.port, code: sess.code.clone() };
    *g = Some(sess);
    Ok(info)
}

#[tauri::command]
fn collab_join(window: tauri::Window, state: tauri::State<Collab>, name: String, addr: String, code: String) -> Result<CollabInfo, String> {
    let mut g = state.0.lock().unwrap();
    if let Some(old) = g.take() {
        old.stop();
    }
    let sess = core::collab::Session::join(&name, &addr, &code, collab_callback(window.app_handle().clone(), window.label().to_string()))?;
    let info = CollabInfo { host: false, ip: String::new(), port: sess.port, code: sess.code.clone() };
    *g = Some(sess);
    Ok(info)
}

#[tauri::command]
fn collab_push(state: tauri::State<Collab>, md: String, block: String) {
    if let Some(s) = state.0.lock().unwrap().as_ref() {
        s.push(&md, &block);
    }
}

#[tauri::command]
fn collab_presence(state: tauri::State<Collab>, block: String) {
    if let Some(s) = state.0.lock().unwrap().as_ref() {
        s.presence(&block);
    }
}

#[tauri::command]
fn collab_stop(state: tauri::State<Collab>) {
    if let Some(s) = state.0.lock().unwrap().take() {
        s.stop();
    }
}

/// 用白話問資料夾裡的文件（本機 BM25，不連網）
#[tauri::command]
fn folder_ask(root: String, question: String) -> Vec<AskHit> {
    core::ask::ask_folder(&root, &question, 12)
        .into_iter()
        .map(|p| AskHit { path: p.path, name: p.name, heading: p.heading, line: p.line, score: p.score, text: p.text, terms: p.terms })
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
struct Gcm(std::sync::RwLock<aes_gcm::Aes256Gcm>);

impl Gcm {
    fn from_key(key: &[u8; 32]) -> Self {
        Self(std::sync::RwLock::new(<aes_gcm::Aes256Gcm as aes_gcm::KeyInit>::new(aes_gcm::aead::generic_array::GenericArray::from_slice(key))))
    }
    /// 還原備份後 sidecar.key 可能換了，重新載入
    fn reload(&self, root: &std::path::Path) {
        if let Some(k) = core::store::load_or_create_key(&root.join("sidecar.key").to_string_lossy(), &|| {
            use aes_gcm::aead::OsRng;
            use aes_gcm::KeyInit;
            aes_gcm::Aes256Gcm::generate_key(OsRng).into()
        }) {
            *self.0.write().unwrap() = <aes_gcm::Aes256Gcm as aes_gcm::KeyInit>::new(aes_gcm::aead::generic_array::GenericArray::from_slice(&k));
        }
    }
}

/// 目前使用的資料根目錄
struct DataRoot(std::path::PathBuf);

impl core::Aead for Gcm {
    fn seal(&self, plain: &[u8]) -> Vec<u8> {
        use aes_gcm::aead::{AeadInPlace, OsRng};
        use aes_gcm::AeadCore;
        let nonce = aes_gcm::Aes256Gcm::generate_nonce(&mut OsRng);
        let mut buf = plain.to_vec();
        let tag = self.0.read().unwrap().encrypt_in_place_detached(&nonce, b"", &mut buf).expect("encrypt");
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
        self.0.read().unwrap().decrypt_in_place_detached(GenericArray::from_slice(iv), b"", &mut buf, GenericArray::from_slice(tag)).ok()?;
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
fn seal_read(c: tauri::State<Gcm>, doc_path: String) -> String {
    sidecar_read(&c, &doc_path, "seal")
}
#[tauri::command(rename_all = "camelCase")]
fn seal_write(c: tauri::State<Gcm>, doc_path: String, json: String) -> bool {
    sidecar_write(&c, &doc_path, "seal", &json)
}
#[tauri::command(rename_all = "camelCase")]
fn replay_read(c: tauri::State<Gcm>, doc_path: String) -> String {
    sidecar_read(&c, &doc_path, "replay")
}
#[tauri::command(rename_all = "camelCase")]
fn replay_write(c: tauri::State<Gcm>, doc_path: String, json: String) -> bool {
    sidecar_write(&c, &doc_path, "replay", &json)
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

// ---------- 對外 HTTP：AI／餘額／連線測試、圖床、語音轉文字 ----------
// 邏輯（組請求、解析回應、錯誤文字）都在 flowriter-core::{ai, imagehost}，這裡只負責真的發出請求。

use core::ai::{AiOut, AiReq, BalanceReq, HttpReq, Kind};
use std::time::{Duration, Instant};

/// (HTTP 狀態碼, 回應文字)；失敗時 (是否逾時, 訊息)
async fn send(r: &HttpReq) -> Result<(u16, String), (bool, String)> {
    let client = reqwest::Client::builder().timeout(Duration::from_secs(r.timeout_secs)).build().map_err(|e| (false, e.to_string()))?;
    let mut b = if r.method == "GET" { client.get(&r.url) } else { client.post(&r.url) };
    for (k, v) in &r.headers {
        b = b.header(k.as_str(), v.as_str());
    }
    if let Some(body) = &r.body {
        b = b.body(body.clone());
    }
    let res = b.send().await.map_err(|e| (e.is_timeout(), e.to_string()))?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(|e| (e.is_timeout(), e.to_string()))?;
    Ok((status, text))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiReqDto {
    kind: String,
    base_url: String,
    api_key: String,
    model: String,
    instruction: String,
    text: String,
    max_tokens: Option<f64>,
}

impl From<AiReqDto> for AiReq {
    fn from(d: AiReqDto) -> Self {
        AiReq {
            kind: if d.kind == "anthropic" { Kind::Anthropic } else { Kind::OpenAi },
            base_url: d.base_url,
            api_key: d.api_key,
            model: d.model,
            instruction: d.instruction,
            text: d.text,
            max_tokens: d.max_tokens,
        }
    }
}

async fn call_ai(r: &AiReq, max_tokens: u32, timeout_secs: u64) -> AiOut {
    let req = match core::ai::build_request(r, max_tokens, timeout_secs) {
        Ok(q) => q,
        Err(e) => return AiOut::Err { error: e, reasoning: false },
    };
    match send(&req).await {
        Ok((status, raw)) => core::ai::parse_response(r, &req.url, status, &raw),
        Err((timed_out, msg)) => AiOut::Err { error: core::ai::net_error(&req.url, timed_out, &msg, timeout_secs), reasoning: false },
    }
}

#[tauri::command]
async fn ai_rewrite(req: AiReqDto) -> serde_json::Value {
    let r: AiReq = req.into();
    let max = core::ai::clamp_max_tokens(r.max_tokens);
    match call_ai(&r, max, 120).await {
        AiOut::Ok { text, usage } => match usage {
            Some(u) => serde_json::json!({ "text": text, "usage": { "in": u.input, "out": u.output } }),
            None => serde_json::json!({ "text": text }),
        },
        AiOut::Err { error, .. } => serde_json::json!({ "error": error }),
    }
}

#[tauri::command]
async fn ai_test(req: AiReqDto) -> serde_json::Value {
    let r: AiReq = req.into();
    let t0 = Instant::now();
    let out = match core::ai::test_request(&r) {
        Ok(q) => match send(&q).await {
            Ok((status, raw)) => core::ai::parse_response(&r, &q.url, status, &raw),
            Err((timed_out, msg)) => AiOut::Err { error: core::ai::net_error(&q.url, timed_out, &msg, q.timeout_secs), reasoning: false },
        },
        Err(e) => AiOut::Err { error: e, reasoning: false },
    };
    let ms = t0.elapsed().as_millis() as u64;
    match core::ai::test_result(out, ms) {
        core::ai::TestResult::Ok { reply, ms } => serde_json::json!({ "ok": true, "reply": reply, "ms": ms }),
        core::ai::TestResult::Failed { error, ms } => serde_json::json!({ "ok": false, "error": error, "ms": ms }),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BalanceDto {
    base_url: String,
    api_key: String,
}

#[tauri::command]
async fn ai_balance(req: BalanceDto) -> serde_json::Value {
    match core::ai::balance_request(&req.base_url, &req.api_key) {
        BalanceReq::Unsupported => serde_json::json!({ "ok": false, "unsupported": true }),
        BalanceReq::Error(e) => serde_json::json!({ "ok": false, "error": e }),
        BalanceReq::Request(kind, q) => match send(&q).await {
            Ok((status, raw)) => match core::ai::parse_balance(kind, &q.url, status, &raw) {
                Ok(lines) => serde_json::json!({ "ok": true, "lines": lines }),
                Err(e) => serde_json::json!({ "ok": false, "error": e }),
            },
            Err((true, _)) => serde_json::json!({ "ok": false, "error": "查詢逾時" }),
            Err((false, m)) => serde_json::json!({ "ok": false, "error": format!("網路錯誤：{m}") }),
        },
    }
}

#[derive(Deserialize)]
struct UploadDto {
    cfg: serde_json::Value,
    name: String,
    data: Vec<u8>,
}

async fn upload(o: UploadDto) -> Result<String, String> {
    use core::imagehost as ih;
    let cfg = ih::normalize_host(&core::jsonv::Json::parse(&o.cfg.to_string()).unwrap_or(core::jsonv::Json::Null));
    let safe = ih::upload_name(&o.name);
    let short = |e: String| e.chars().take(160).collect::<String>();
    match ih::upload_plan(&cfg)? {
        ih::UploadPlan::PicGo { url } => {
            // PicGo 的介面吃「本機檔案路徑」，所以先寫一個暫存檔，用完就刪
            let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
            let tmp = std::env::temp_dir().join(format!("flowriter-{ms}-{safe}"));
            tokio::fs::write(&tmp, &o.data).await.map_err(|e| short(e.to_string()))?;
            let body = ih::picgo_body(&tmp.to_string_lossy());
            let r = send(&HttpReq { method: "POST", url, headers: vec![("Content-Type".into(), "application/json".into())], body: Some(body), timeout_secs: 60 }).await;
            let _ = tokio::fs::remove_file(&tmp).await;
            let (status, raw) = r.map_err(|(_, m)| short(m))?;
            ih::picgo_result(status, &raw)
        }
        ih::UploadPlan::Custom { url, field, headers } => {
            let part = reqwest::multipart::Part::bytes(o.data).file_name(safe);
            let form = reqwest::multipart::Form::new().part(field, part);
            let client = reqwest::Client::builder().timeout(Duration::from_secs(60)).build().map_err(|e| short(e.to_string()))?;
            let mut b = client.post(&url).multipart(form);
            for (k, v) in headers {
                b = b.header(k, v);
            }
            let res = b.send().await.map_err(|e| short(e.to_string()))?;
            let status = res.status().as_u16();
            let text = res.text().await.map_err(|e| short(e.to_string()))?;
            ih::custom_result(status, &text, &cfg.custom_path)
        }
    }
}

#[tauri::command(rename_all = "camelCase")]
async fn imagehost_upload(o: UploadDto) -> serde_json::Value {
    match upload(o).await {
        Ok(url) => serde_json::json!({ "ok": true, "url": url }),
        Err(error) => serde_json::json!({ "ok": false, "error": error }),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TranscribeCfg {
    base_url: Option<String>,
    api_key: Option<String>,
    model: Option<String>,
}

#[tauri::command(rename_all = "camelCase")]
async fn voice_transcribe(doc_path: String, id: String, cfg: TranscribeCfg) -> serde_json::Value {
    let fail = |e: String| serde_json::json!({ "error": e });
    if !core::ok_voice_id(&id) {
        return fail("無效的語音編號".into());
    }
    let plan = match core::imagehost::transcribe_plan(cfg.base_url.as_deref(), cfg.model.as_deref()) {
        Ok(p) => p,
        Err(e) => return fail(e),
    };
    let Some(audio) = core::voice_load(&doc_path, &id) else { return fail("找不到音檔".into()) };
    let part = match reqwest::multipart::Part::bytes(audio).file_name(format!("{id}.webm")).mime_str("audio/webm") {
        Ok(p) => p,
        Err(e) => return fail(e.to_string()),
    };
    let form = reqwest::multipart::Form::new().part("file", part).text("model", plan.model).text("language", "zh").text("response_format", "json");
    let client = match reqwest::Client::builder().timeout(Duration::from_secs(120)).build() {
        Ok(c) => c,
        Err(e) => return fail(e.to_string()),
    };
    let mut b = client.post(&plan.url).multipart(form);
    if let Some(k) = cfg.api_key.as_deref().filter(|k| !k.is_empty()) {
        b = b.bearer_auth(k);
    }
    match b.send().await {
        Ok(res) => {
            let status = res.status().as_u16();
            let raw = res.text().await.unwrap_or_default();
            match core::imagehost::parse_transcribe(status, &raw) {
                Ok(text) => serde_json::json!({ "text": text }),
                Err(e) => fail(e),
            }
        }
        Err(e) if e.is_timeout() => fail("轉文字逾時".into()),
        Err(e) => fail(format!("連線失敗：{}", e.to_string().chars().take(120).collect::<String>())),
    }
}

// ---------- 資料備份／還原／搬家 ----------

#[tauri::command]
fn data_location(r: tauri::State<DataRoot>) -> serde_json::Value {
    serde_json::json!({ "dir": r.0.to_string_lossy() })
}

#[tauri::command]
async fn data_backup(
    app: tauri::AppHandle,
    root: tauri::State<'_, DataRoot>,
    local: std::collections::HashMap<String, String>,
) -> Result<serde_json::Value, ()> {
    let fail = |reason: String| Ok(serde_json::json!({ "ok": false, "reason": reason }));
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() / 86400).unwrap_or(0);
    let (y, m, d) = core::backup::civil_from_days(stamp as i64);
    let Some(path) = app
        .dialog()
        .file()
        .set_title(crate::i18n::t("備份使用者資料"))
        .set_file_name(format!("Flowriter-backup-{y:04}-{m:02}-{d:02}.flowbak"))
        .add_filter(crate::i18n::t("Flowriter 備份"), &["flowbak"])
        .blocking_save_file()
        .and_then(|p| p.into_path().ok())
    else {
        return fail("cancel".into());
    };
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    let local: Vec<(String, String)> = local.into_iter().collect();
    let out = path.to_string_lossy().into_owned();
    let root = root.0.clone();
    let res = tauri::async_runtime::spawn_blocking(move || core::backup::write_backup(&root, &out, &local, now)).await.map_err(|_| ())?;
    match res {
        Ok(done) => Ok(serde_json::json!({ "ok": true, "path": path.to_string_lossy(), "count": done.count, "bytes": done.bytes })),
        Err(e) => fail(e),
    }
}

#[tauri::command]
async fn data_restore(app: tauri::AppHandle, root: tauri::State<'_, DataRoot>, gcm: tauri::State<'_, Gcm>) -> Result<serde_json::Value, ()> {
    let fail = |reason: String| Ok(serde_json::json!({ "ok": false, "reason": reason }));
    let Some(path) = app
        .dialog()
        .file()
        .set_title(crate::i18n::t("匯入備份"))
        .add_filter(crate::i18n::t("Flowriter 備份"), &["flowbak"])
        .blocking_pick_file()
        .and_then(|p| p.into_path().ok())
    else {
        return fail("cancel".into());
    };
    let (r, src) = (root.0.clone(), path.to_string_lossy().into_owned());
    let res = tauri::async_runtime::spawn_blocking(move || core::backup::restore_backup(&r, &src)).await.map_err(|_| ())?;
    match res {
        Ok(done) => {
            gcm.reload(&root.0);
            let local: serde_json::Map<String, serde_json::Value> = done.local.into_iter().map(|(k, v)| (k, serde_json::Value::String(v))).collect();
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            Ok(serde_json::json!({ "ok": true, "count": done.count, "local": local, "name": name }))
        }
        Err(e) => fail(e),
    }
}

#[tauri::command]
async fn data_move_dir(app: tauri::AppHandle, root: tauri::State<'_, DataRoot>) -> Result<serde_json::Value, ()> {
    let fail = |reason: String| Ok(serde_json::json!({ "ok": false, "reason": reason }));
    let Some(chosen) = app.dialog().file().set_title(crate::i18n::t("選擇新的資料資料夾")).blocking_pick_folder().and_then(|p| p.into_path().ok()) else {
        return fail("cancel".into());
    };
    let from = root.0.clone();
    let res = tauri::async_runtime::spawn_blocking(move || core::backup::move_data(&from, &chosen)).await.map_err(|_| ())?;
    let target = match res {
        Ok(t) => t,
        Err(e) => return fail(e),
    };
    let boot = app.path().data_dir().map(|d| d.join("Flowriter-boot.json"));
    match boot.map_err(|e| e.to_string()).and_then(|b| std::fs::write(b, core::backup::boot_pointer(&target)).map_err(|e| e.to_string())) {
        Ok(()) => Ok(serde_json::json!({ "ok": true, "path": target.to_string_lossy() })),
        Err(e) => fail(e),
    }
}

#[tauri::command]
fn data_relaunch(app: tauri::AppHandle) {
    app.restart();
}

// ---------- Git 同步 ----------

/// 以系統 git 執行（參數陣列、不經 shell、有逾時；不提示輸入帳密）
struct SysGit;

impl core::gitsync::Git for SysGit {
    fn run(&self, cwd: &str, args: &[&str], timeout_secs: u64) -> core::gitsync::Out {
        use std::io::Read;
        use std::process::{Command, Stdio};
        let mut cmd = Command::new("git");
        cmd.args(args).current_dir(cwd).env("GIT_TERMINAL_PROMPT", "0").env("LC_ALL", "C.UTF-8").stdout(Stdio::piped()).stderr(Stdio::piped()).stdin(Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        }
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return core::gitsync::Out { ok: false, out: "NO_GIT".into() },
            Err(e) => return core::gitsync::Out { ok: false, out: e.to_string() },
        };
        let mut so = child.stdout.take().unwrap();
        let mut se = child.stderr.take().unwrap();
        let t_out = std::thread::spawn(move || {
            let mut b = Vec::new();
            let _ = so.read_to_end(&mut b);
            b
        });
        let t_err = std::thread::spawn(move || {
            let mut b = Vec::new();
            let _ = se.read_to_end(&mut b);
            b
        });
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(timeout_secs);
        let mut ok = false;
        loop {
            match child.try_wait() {
                Ok(Some(st)) => {
                    ok = st.success();
                    break;
                }
                Ok(None) if std::time::Instant::now() < deadline => std::thread::sleep(std::time::Duration::from_millis(20)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
            }
        }
        let so = String::from_utf8_lossy(&t_out.join().unwrap_or_default()).into_owned();
        let se = String::from_utf8_lossy(&t_err.join().unwrap_or_default()).into_owned();
        let out = if se.is_empty() { so } else { format!("{so}\n{se}") };
        core::gitsync::Out { ok, out: out.trim().to_string() }
    }
}

#[derive(serde::Serialize)]
struct GitChangeDto {
    path: String,
    status: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct GitStatusDto {
    git_ok: bool,
    is_repo: bool,
    root: String,
    branch: String,
    remote: String,
    changes: Vec<GitChangeDto>,
    ahead: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(serde::Serialize)]
struct GitOut {
    ok: bool,
    out: String,
}

impl From<core::gitsync::Out> for GitOut {
    fn from(o: core::gitsync::Out) -> Self {
        Self { ok: o.ok, out: o.out }
    }
}

#[tauri::command]
async fn git_status(dir: String) -> Result<GitStatusDto, ()> {
    let s = tauri::async_runtime::spawn_blocking(move || core::gitsync::status(&SysGit, &dir)).await.map_err(|_| ())?;
    Ok(GitStatusDto {
        git_ok: s.git_ok,
        is_repo: s.is_repo,
        root: s.root,
        branch: s.branch,
        remote: s.remote,
        changes: s.changes.into_iter().map(|c| GitChangeDto { path: c.path, status: c.status }).collect(),
        ahead: s.ahead,
        error: s.error,
    })
}

#[tauri::command]
async fn git_init(dir: String) -> Result<GitOut, ()> {
    tauri::async_runtime::spawn_blocking(move || core::gitsync::init(&SysGit, &dir).into()).await.map_err(|_| ())
}

#[tauri::command]
async fn git_remote(root: String, url: String) -> Result<GitOut, ()> {
    tauri::async_runtime::spawn_blocking(move || core::gitsync::set_remote(&SysGit, &root, &url).into()).await.map_err(|_| ())
}

#[tauri::command]
async fn git_pull(root: String) -> Result<GitOut, ()> {
    tauri::async_runtime::spawn_blocking(move || core::gitsync::pull(&SysGit, &root).into()).await.map_err(|_| ())
}

#[tauri::command(rename_all = "camelCase")]
async fn git_sync(root: String, message: String, only_docs: bool) -> Result<GitOut, ()> {
    tauri::async_runtime::spawn_blocking(move || core::gitsync::sync(&SysGit, &root, &message, only_docs).into()).await.map_err(|_| ())
}

// ---------- 音樂庫與氛圍音 ----------

#[derive(serde::Serialize, serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TrackDto {
    id: String,
    file: String,
    title: String,
    added: f64,
    #[serde(default)]
    missing: bool,
}

#[derive(serde::Serialize, serde::Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PlaylistDto {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    icon: String,
    #[serde(default)]
    cover: Option<String>,
    #[serde(default)]
    track_ids: Vec<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct MusicStateDto {
    dir: String,
    is_default: bool,
    tracks: Vec<TrackDto>,
    playlists: Vec<PlaylistDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    added: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    removed: Option<usize>,
}

fn music_state_dto(root: &std::path::Path, dir: &std::path::Path, idx: &core::music::Index, delta: Option<(usize, usize)>) -> MusicStateDto {
    let st = core::music::state(root, dir, idx);
    MusicStateDto {
        dir: st.dir,
        is_default: st.is_default,
        tracks: st.tracks.into_iter().map(|t| TrackDto { id: t.id, file: t.file, title: t.title, added: t.added, missing: t.missing }).collect(),
        playlists: st.playlists.into_iter().map(|p| PlaylistDto { id: p.id, name: p.name, icon: p.icon, cover: p.cover, track_ids: p.track_ids }).collect(),
        added: delta.map(|d| d.0),
        removed: delta.map(|d| d.1),
    }
}

fn new_id() -> String {
    use aes_gcm::aead::rand_core::RngCore;
    let mut b = [0u8; 6];
    aes_gcm::aead::OsRng.fill_bytes(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as f64).unwrap_or(0.0)
}

fn audio_filter_exts() -> Vec<&'static str> {
    core::music::MUSIC_EXTS.iter().map(|x| &x[1..]).collect()
}

#[tauri::command]
fn music_state(root: tauri::State<DataRoot>) -> MusicStateDto {
    let dir = core::music::lib_dir(&root.0);
    music_state_dto(&root.0, &dir, &core::music::load_index(&dir), None)
}

#[tauri::command]
async fn music_set_dir(app: tauri::AppHandle, root: tauri::State<'_, DataRoot>) -> Result<Option<MusicStateDto>, ()> {
    let Some(dir) = app.dialog().file().set_title(crate::i18n::t("選擇音樂庫資料夾")).blocking_pick_folder().and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    if core::music::set_dir(&root.0, &dir).is_err() {
        return Ok(None);
    }
    Ok(Some(music_state_dto(&root.0, &dir, &core::music::load_index(&dir), None)))
}

#[tauri::command]
async fn music_import(app: tauri::AppHandle, root: tauri::State<'_, DataRoot>) -> Result<Option<MusicStateDto>, ()> {
    let exts = audio_filter_exts();
    let Some(files) = app.dialog().file().set_title(crate::i18n::t("匯入音樂")).add_filter(crate::i18n::t("音訊"), &exts).blocking_pick_files() else {
        return Ok(None);
    };
    let srcs: Vec<std::path::PathBuf> = files.into_iter().filter_map(|f| f.into_path().ok()).collect();
    if srcs.is_empty() {
        return Ok(None);
    }
    let root = root.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let dir = core::music::lib_dir(&root);
        let mut idx = core::music::load_index(&dir);
        core::music::import_files(&dir, &mut idx, &srcs, now_ms(), &new_id).ok()?;
        core::music::save_index(&dir, &idx).ok()?;
        Some(music_state_dto(&root, &dir, &idx, None))
    })
    .await
    .map_err(|_| ())
}

/// 讀取線上歌單的曲目清單（只有歌名與歌手）；錯誤是代碼，前端轉成說明文字
#[tauri::command]
async fn music_fetch_playlist(source: String, input: String) -> Result<serde_json::Value, String> {
    let r = playlist_import::fetch(&source, &input).await?;
    Ok(serde_json::json!({
        "name": r.name,
        "tracks": r.tracks.into_iter().map(|(t, a)| serde_json::json!({ "title": t, "artist": a })).collect::<Vec<_>>()
    }))
}

#[tauri::command]
async fn music_scan(root: tauri::State<'_, DataRoot>) -> Result<Option<MusicStateDto>, ()> {
    let root = root.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let dir = core::music::lib_dir(&root);
        let mut idx = core::music::load_index(&dir);
        let delta = core::music::scan(&dir, &mut idx, now_ms(), &new_id);
        core::music::save_index(&dir, &idx).ok()?;
        Some(music_state_dto(&root, &dir, &idx, Some(delta)))
    })
    .await
    .map_err(|_| ())
}

/// 以原始位元組回傳（不經 JSON，大檔也不會膨脹）；找不到就回錯誤，前端轉成 null
#[tauri::command]
fn music_read(root: tauri::State<DataRoot>, id: String) -> Result<tauri::ipc::Response, ()> {
    let dir = core::music::lib_dir(&root.0);
    core::music::read_track(&dir, &core::music::load_index(&dir), &id).map(tauri::ipc::Response::new).ok_or(())
}

#[tauri::command]
fn music_save_playlists(root: tauri::State<DataRoot>, playlists: Vec<PlaylistDto>) -> MusicStateDto {
    let dir = core::music::lib_dir(&root.0);
    let mut idx = core::music::load_index(&dir);
    let input = playlists.into_iter().map(|p| core::music::Playlist { id: p.id, name: p.name, icon: p.icon, cover: p.cover, track_ids: p.track_ids }).collect();
    core::music::save_playlists(&dir, &mut idx, input, &new_id);
    let _ = core::music::save_index(&dir, &idx);
    music_state_dto(&root.0, &dir, &idx, None)
}

#[tauri::command]
fn music_remove_track(root: tauri::State<DataRoot>, id: String) -> MusicStateDto {
    let dir = core::music::lib_dir(&root.0);
    let mut idx = core::music::load_index(&dir);
    core::music::remove_track(&mut idx, &id);
    let _ = core::music::save_index(&dir, &idx);
    music_state_dto(&root.0, &dir, &idx, None)
}

#[tauri::command]
async fn music_cover(app: tauri::AppHandle, root: tauri::State<'_, DataRoot>) -> Result<Option<String>, ()> {
    let exts: Vec<&str> = core::music::IMG_EXTS.iter().map(|x| &x[1..]).collect();
    let Some(src) = app.dialog().file().set_title(crate::i18n::t("選擇封面圖片")).add_filter(crate::i18n::t("圖片"), &exts).blocking_pick_file().and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    Ok(core::music::add_cover(&core::music::lib_dir(&root.0), &src, &new_id()))
}

#[tauri::command(rename_all = "camelCase")]
fn music_cover_data(root: tauri::State<DataRoot>, rel: String) -> Option<String> {
    core::music::cover_data(&core::music::lib_dir(&root.0), &rel)
}

/// 隨程式附帶的氛圍音資料夾（安裝版在 resource_dir/ambient；開發時在專案的 resources/ambient）
fn ambient_dirs(app: &tauri::AppHandle, root: &std::path::Path) -> (std::path::PathBuf, Option<std::path::PathBuf>) {
    let bundled = app.path().resource_dir().ok().map(|d| d.join("ambient")).filter(|d| d.is_dir()).or_else(|| {
        std::env::current_dir().ok().into_iter().flat_map(|c| [c.join("resources/ambient"), c.join("../resources/ambient")]).find(|d| d.is_dir())
    });
    (root.join("ambient"), bundled)
}

#[tauri::command]
fn ambient_list(app: tauri::AppHandle, root: tauri::State<DataRoot>) -> std::collections::BTreeMap<String, String> {
    let (u, b) = ambient_dirs(&app, &root.0);
    core::music::ambient_list(&u, b.as_deref()).into_iter().map(|(k, v)| (k, v.to_string())).collect()
}

#[tauri::command]
fn ambient_read(app: tauri::AppHandle, root: tauri::State<DataRoot>, kind: String) -> Result<tauri::ipc::Response, ()> {
    let (u, b) = ambient_dirs(&app, &root.0);
    core::music::ambient_read(&u, b.as_deref(), &kind).map(tauri::ipc::Response::new).ok_or(())
}

#[tauri::command]
async fn ambient_import(app: tauri::AppHandle, root: tauri::State<'_, DataRoot>, kind: String) -> Result<bool, ()> {
    if !core::music::AMBIENT_KINDS.contains(&kind.as_str()) {
        return Ok(false);
    }
    let exts: Vec<&str> = core::music::AMBIENT_EXTS.iter().map(|x| &x[1..]).collect();
    let Some(src) = app.dialog().file().set_title(crate::i18n::t("選擇錄音檔（建議可無縫循環的 ogg / mp3 / wav）")).add_filter(crate::i18n::t("音訊"), &exts).blocking_pick_file().and_then(|p| p.into_path().ok()) else {
        return Ok(false);
    };
    Ok(core::music::ambient_import(&root.0.join("ambient"), &kind, &src))
}

#[tauri::command]
fn ambient_remove(root: tauri::State<DataRoot>, kind: String) -> bool {
    core::music::ambient_remove(&root.0.join("ambient"), &kind)
}

// ---------- 收件匣（寫入部分）與連結圖譜 ----------
// 全域快捷鍵與浮動輸入視窗要等「多視窗」那一步才做；這裡先提供寫入 Inbox.md 與路徑查詢。

fn inbox_file(app: &tauri::AppHandle) -> std::path::PathBuf {
    let docs = app.path().document_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    // 舊版資料夾拼成「Flowiter」；已有舊收件匣的人繼續用它，新使用者用正式名稱 Flowriter
    let old = docs.join("Flowiter").join("Inbox.md");
    if old.exists() { old } else { docs.join("Flowriter").join("Inbox.md") }
}

#[tauri::command]
fn inbox_path(app: tauri::AppHandle) -> String {
    inbox_file(&app).to_string_lossy().into_owned()
}

#[tauri::command]
fn inbox_append(app: tauri::AppHandle, text: String) -> bool {
    use chrono::{Datelike, Timelike};
    let n = chrono::Local::now();
    core::inbox::append(&inbox_file(&app), &text, (n.year() as i64, n.month(), n.day(), n.hour(), n.minute()))
}

#[derive(serde::Serialize)]
struct GNodeDto {
    id: String,
    label: String,
    path: Option<String>,
    ghost: bool,
}

#[derive(serde::Serialize)]
struct GEdgeDto {
    s: String,
    t: String,
}

#[derive(serde::Serialize)]
struct GraphDto {
    nodes: Vec<GNodeDto>,
    edges: Vec<GEdgeDto>,
    truncated: bool,
    files: usize,
}

#[tauri::command]
async fn graph_build(folder: String) -> Result<GraphDto, ()> {
    let (g, files) = tauri::async_runtime::spawn_blocking(move || core::linkgraph::scan_folder(&folder)).await.map_err(|_| ())?;
    Ok(GraphDto {
        nodes: g.nodes.into_iter().map(|n| GNodeDto { id: n.id, label: n.label, path: n.path, ghost: n.ghost }).collect(),
        edges: g.edges.into_iter().map(|e| GEdgeDto { s: e.s, t: e.t }).collect(),
        truncated: g.truncated,
        files,
    })
}

// ---------- 視窗基本功能與關閉詢問 ----------

/// 每個視窗（以 label 為鍵）的關閉狀態
#[derive(Default)]
struct Guards(std::sync::Mutex<std::collections::HashMap<String, core::window::Guard>>);

impl Guards {
    fn with<R>(&self, label: &str, f: impl FnOnce(&mut core::window::Guard) -> R) -> R {
        let mut m = self.0.lock().unwrap();
        f(m.entry(label.to_string()).or_default())
    }
}

/// 關閉請求：照 core 的狀態機決定放行、詢問或忽略。對話框用非阻塞的 show，不卡住事件迴圈
fn handle_close_requested(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    use core::window::{answer_quit, answer_save, close_requested, CloseStep, SaveAction, SaveAnswer};
    use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogKind};
    let app = window.app_handle().clone();
    let label = window.label().to_string();
    if !core::window::is_editor_label(&label) {
        return; // 圖譜、收件匣等輔助視窗：直接關，不詢問
    }
    let count = app.webview_windows().keys().filter(|l| core::window::is_editor_label(l)).count();
    let guards = app.state::<Guards>();
    let step = guards.with(&label, |g| close_requested(g, count));
    match step {
        CloseStep::Proceed => {}
        CloseStep::Ignore => api.prevent_close(),
        CloseStep::AskQuit => {
            api.prevent_close();
            let w = window.clone();
            app.dialog().message(crate::i18n::t("要退出 Flowriter 嗎？")).kind(MessageDialogKind::Info).buttons(MessageDialogButtons::OkCancelCustom(crate::i18n::t("退出"), crate::i18n::t("取消"))).show(move |quit| {
                let close = w.app_handle().state::<Guards>().with(w.label(), |g| answer_quit(g, quit));
                if close {
                    let _ = w.close();
                }
            });
        }
        CloseStep::AskSave => {
            api.prevent_close();
            let w = window.clone();
            // 一個對話框三顆按鈕：是（儲存後關閉）／否（不儲存直接關閉）／取消。關掉對話框視為取消
            let (yes, no, cancel) = (crate::i18n::t("是"), crate::i18n::t("否"), crate::i18n::t("取消"));
            let (y2, n2) = (yes.clone(), no.clone());
            app.dialog()
                .message(crate::i18n::t("有尚未儲存的更改，要儲存嗎？"))
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::YesNoCancelCustom(yes, no, cancel))
                .show_with_result(move |res| {
                    use tauri_plugin_dialog::MessageDialogResult as R;
                    let ans = match res {
                        R::Yes => SaveAnswer::Save,
                        R::No => SaveAnswer::Discard,
                        R::Custom(s) if s == y2 => SaveAnswer::Save,
                        R::Custom(s) if s == n2 => SaveAnswer::Discard,
                        _ => SaveAnswer::Cancel,
                    };
                    let act = w.app_handle().state::<Guards>().with(w.label(), |g| answer_save(g, ans));
                    match act {
                        SaveAction::SaveAllAndQuit => {
                            let _ = w.emit_to(w.label(), "menu", "app.saveAllAndQuit");
                        }
                        SaveAction::CloseNow => {
                            let _ = w.close();
                        }
                        _ => {}
                    }
                });
        }
    }
}

/// 換視窗／工作列圖示（png_b64 為 PNG）。
#[tauri::command]
fn set_app_icon(app: tauri::AppHandle, png_b64: String) -> Result<(), String> {
    let png = core::base64::decode(&png_b64).ok_or("bad")?;
    let img = tauri::image::Image::from_bytes(&png).map_err(|_| "bad".to_string())?;
    for (_, w) in app.webview_windows() {
        let _ = w.set_icon(img.clone());
    }
    Ok(())
}

/// 換 .md 檔案圖示：PNG 存成 .ico 放在資料夾，再寫入目前使用者的檔案關聯。
#[tauri::command]
fn set_file_icon(app: tauri::AppHandle, png_b64: String) -> Result<(), String> {
    let png = core::base64::decode(&png_b64).ok_or("bad")?;
    let ico = icons::png_to_ico(&png).ok_or("bad")?;
    let dir = app.path().app_data_dir().map_err(|_| "dir".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|_| "dir".to_string())?;
    // 檔名帶上內容雜湊：登錄值一變，檔案總管才會放棄舊的圖示快取
    let tag: u32 = png.iter().fold(2166136261u32, |h, b| (h ^ *b as u32).wrapping_mul(16777619));
    let path = dir.join(format!("md-{tag:08x}.ico"));
    std::fs::write(&path, ico).map_err(|_| "write".to_string())?;
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for e in rd.flatten() {
            let n = e.file_name().to_string_lossy().to_string();
            if n.starts_with("md-") && n.ends_with(".ico") && e.path() != path {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    icons::apply_file_icon(&path)
}

#[tauri::command]
fn set_ui_lang(lang: String) {
    i18n::set_lang(&lang);
}

#[tauri::command]
fn doc_dirty(window: tauri::Window, guards: tauri::State<Guards>, dirty: bool) {
    guards.with(window.label(), |g| g.dirty = dirty);
}

/// 略過未儲存提示直接關閉（儲存完成後由畫面呼叫）
#[tauri::command]
fn win_force_close(window: tauri::Window, guards: tauri::State<Guards>) {
    guards.with(window.label(), |g| g.force = true);
    let _ = window.close();
}

#[tauri::command]
fn win_close(window: tauri::Window) {
    let _ = window.close();
}

#[tauri::command]
fn win_minimize(window: tauri::Window) {
    let _ = window.minimize();
}

#[tauri::command]
fn win_toggle_maximize(window: tauri::Window) {
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    } else {
        let _ = window.maximize();
    }
}

#[tauri::command]
fn win_drag(window: tauri::Window) {
    let _ = window.start_dragging();
}

#[tauri::command]
fn win_fullscreen(window: tauri::Window) {
    let on = !window.is_fullscreen().unwrap_or(false);
    if window.set_fullscreen(on).is_ok() {
        let _ = window.emit_to(window.label(), "win:fullscreen-state", on);
    }
}

/// 歡迎畫面期間不能最小化、不能關閉
#[tauri::command]
fn win_splash(window: tauri::Window, on: bool) {
    let _ = window.set_minimizable(!on);
    let _ = window.set_closable(!on);
}

struct StickyPrev {
    pos: tauri::PhysicalPosition<i32>,
    size: tauri::PhysicalSize<u32>,
    maximized: bool,
}

#[derive(Default)]
struct Sticky(std::sync::Mutex<Option<StickyPrev>>);

#[tauri::command]
fn window_sticky(window: tauri::Window, st: tauri::State<Sticky>, on: bool) {
    let mut prev = st.0.lock().unwrap();
    if on && prev.is_none() {
        let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) else { return };
        let maximized = window.is_maximized().unwrap_or(false);
        if maximized {
            let _ = window.unmaximize();
        }
        let scale = window.scale_factor().unwrap_or(1.0);
        let (x, y, w, h) = core::window::sticky_bounds(pos.x, pos.y, size.width, scale);
        let _ = window.set_min_size(Some(tauri::LogicalSize::new(300.0, 180.0)));
        let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
        let _ = window.set_size(tauri::PhysicalSize::new(w, h));
        let _ = window.set_always_on_top(true);
        *prev = Some(StickyPrev { pos, size, maximized });
    } else if !on {
        if let Some(p) = prev.take() {
            let _ = window.set_always_on_top(false);
            let _ = window.set_min_size(Some(tauri::LogicalSize::new(720.0, 480.0)));
            let _ = window.set_position(p.pos);
            let _ = window.set_size(p.size);
            if p.maximized {
                let _ = window.maximize();
            }
        }
    }
}

/// 原生確認對話框（不用 window.confirm，它會讓編輯器失去焦點）
#[tauri::command]
async fn dialog_confirm(app: tauri::AppHandle, message: String, detail: Option<String>, ok: Option<String>, cancel: Option<String>) -> bool {
    use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogKind};
    let (m, d, ok, cancel) = core::window::confirm_texts(&message, detail.as_deref(), ok.as_deref(), cancel.as_deref());
    let text = match d {
        Some(d) => format!("{m}\n\n{d}"),
        None => m,
    };
    app.dialog().message(text).kind(MessageDialogKind::Info).buttons(MessageDialogButtons::OkCancelCustom(ok, cancel)).blocking_show()
}

/// 三按鈕對話框：回傳 "yes"／"no"／"cancel"（關掉對話框算 cancel）
#[tauri::command]
async fn dialog_ask3(app: tauri::AppHandle, message: String, yes: String, no: String, cancel: String) -> String {
    use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogKind, MessageDialogResult as R};
    let (y2, n2) = (yes.clone(), no.clone());
    let res = app.dialog().message(message).kind(MessageDialogKind::Warning).buttons(MessageDialogButtons::YesNoCancelCustom(yes, no, cancel)).blocking_show_with_result();
    match res {
        R::Yes => "yes",
        R::No => "no",
        R::Custom(s) if s == y2 => "yes",
        R::Custom(s) if s == n2 => "no",
        _ => "cancel",
    }
    .to_string()
}

#[tauri::command]
fn app_version(app: tauri::AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
fn shell_external(app: tauri::AppHandle, url: String) {
    use tauri_plugin_opener::OpenerExt;
    if core::window::open_external_ok(&url) {
        let _ = app.opener().open_url(url, None::<&str>);
    }
}

#[tauri::command]
fn shell_reveal(app: tauri::AppHandle, path: String) {
    use tauri_plugin_opener::OpenerExt;
    let _ = app.opener().reveal_item_in_dir(path);
}

// ---------- 多視窗、單一實例、檔案關聯、收件匣快捷鍵、本機圖片協定 ----------

#[derive(serde::Serialize, Clone)]
struct DocOut {
    path: Option<String>,
    name: String,
    md: String,
    saved: String,
}

impl From<core::window::InitialDoc> for DocOut {
    fn from(d: core::window::InitialDoc) -> Self {
        Self { path: d.path, name: d.name, md: d.md, saved: d.saved }
    }
}

#[derive(serde::Deserialize)]
struct DocIn {
    path: Option<String>,
    name: Option<String>,
    md: Option<String>,
    saved: Option<String>,
}

#[derive(serde::Deserialize)]
struct PosIn {
    x: f64,
    y: f64,
}

struct Multi {
    pending_doc: std::sync::Mutex<std::collections::HashMap<String, core::window::InitialDoc>>,
    queued_ext: std::sync::Mutex<std::collections::HashMap<String, Vec<String>>>,
    ready: std::sync::Mutex<std::collections::HashSet<String>>,
    graph_owner: std::sync::Mutex<std::collections::HashMap<String, String>>,
    paths: std::sync::Mutex<core::window::OpenPaths>,
    counter: std::sync::atomic::AtomicU32,
    inbox_accel: std::sync::Mutex<Option<String>>,
}

impl Multi {
    fn new() -> Self {
        Self {
            pending_doc: Default::default(),
            queued_ext: Default::default(),
            ready: Default::default(),
            graph_owner: Default::default(),
            paths: std::sync::Mutex::new(core::window::OpenPaths::new(cfg!(windows))),
            counter: std::sync::atomic::AtomicU32::new(2),
            inbox_accel: Default::default(),
        }
    }
    fn next_label(&self, prefix: &str) -> String {
        format!("{prefix}{}", self.counter.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
    }
    fn forget(&self, label: &str) {
        self.pending_doc.lock().unwrap().remove(label);
        self.queued_ext.lock().unwrap().remove(label);
        self.ready.lock().unwrap().remove(label);
        self.graph_owner.lock().unwrap().remove(label);
        self.paths.lock().unwrap().forget(label);
    }
}

/// 新的編輯視窗（與 tauri.conf.json 裡的主視窗相同外觀）。`at` 是螢幕上的邏輯座標
fn new_editor_window(app: &tauri::AppHandle, initial: Option<core::window::InitialDoc>, at: Option<(f64, f64)>) -> Option<tauri::WebviewWindow> {
    let multi = app.state::<Multi>();
    let label = multi.next_label("w");
    if let Some(d) = initial {
        multi.pending_doc.lock().unwrap().insert(label.clone(), d);
    }
    let mut b = tauri::WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::App("index.html".into()))
        .title("Flowriter")
        .inner_size(1180.0, 800.0)
        .min_inner_size(720.0, 480.0)
        .decorations(false)
        .transparent(true)
        .disable_drag_drop_handler(); // 讓網頁自己的拖放（拖入圖片、側欄排序）能運作
    if let Some((x, y)) = at {
        b = b.position(x, y);
    }
    match b.build() {
        Ok(w) => Some(w),
        Err(_) => {
            multi.forget(&label);
            None
        }
    }
}

fn logical_pos(w: &tauri::WebviewWindow) -> Option<(f64, f64)> {
    let s = w.scale_factor().ok()?;
    let p = w.outer_position().ok()?.to_logical::<f64>(s);
    Some((p.x, p.y))
}

fn doc_from(d: DocIn) -> Option<core::window::InitialDoc> {
    core::window::sanitize_doc(d.path, d.name, d.md, d.saved)
}

/// 注意：Windows 上在同步命令裡建立視窗會卡死（新視窗停在白屏），建立視窗的命令都必須是 async
#[tauri::command]
async fn win_new(app: tauri::AppHandle) {
    new_editor_window(&app, None, None);
}

/// 分頁拖出成新視窗
#[tauri::command]
async fn win_detach(app: tauri::AppHandle, window: tauri::WebviewWindow, doc: DocIn, pos: Option<PosIn>) -> bool {
    let Some(init) = doc_from(doc) else { return false };
    let at = core::window::detach_position(pos.map(|p| (p.x, p.y)), logical_pos(&window));
    new_editor_window(&app, Some(init), at).is_some()
}

/// 分頁放在別的視窗的分頁列就併進去；放在空白處就開新視窗。回傳 "moved" | "detached" | "none"
#[tauri::command(rename_all = "camelCase")]
async fn win_drop_tab(app: tauri::AppHandle, window: tauri::WebviewWindow, doc: DocIn, pos: Option<PosIn>, only_tab: bool) -> &'static str {
    let guards = app.state::<Guards>();
    let Some(init) = doc_from(doc) else { return "none" };
    let from = window.label().to_string();
    if let Some(p) = pos.as_ref().filter(|p| p.x.is_finite() && p.y.is_finite()) {
        let rects: Vec<core::window::WinRect> = app
            .webview_windows()
            .into_iter()
            .filter(|(l, _)| core::window::is_editor_label(l))
            .filter_map(|(l, w)| {
                let s = w.scale_factor().ok()?;
                let (pp, sz) = (w.outer_position().ok()?.to_logical::<f64>(s), w.outer_size().ok()?.to_logical::<f64>(s));
                Some(core::window::WinRect { label: l, x: pp.x, y: pp.y, w: sz.width, h: sz.height, visible: w.is_visible().unwrap_or(false), minimized: w.is_minimized().unwrap_or(false) })
            })
            .collect();
        if let Some(target) = core::window::find_drop_target(&rects, &from, p.x, p.y) {
            let _ = app.emit_to(target.as_str(), "tab:adopt", DocOut::from(init));
            if let Some(t) = app.get_webview_window(&target) {
                let _ = t.show();
                let _ = t.set_focus();
            }
            if only_tab {
                // 內容已經交給對方，這個視窗直接關掉
                guards.with(&from, |g| {
                    g.dirty = false;
                    g.force = true;
                });
                let w = window.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = w.close();
                });
            }
            return "moved";
        }
    }
    if only_tab {
        return "none";
    }
    let at = core::window::detach_position(pos.map(|p| (p.x, p.y)), logical_pos(&window));
    new_editor_window(&app, Some(init), at);
    "detached"
}

#[tauri::command]
fn app_initial_doc(window: tauri::WebviewWindow, multi: tauri::State<Multi>) -> Option<DocOut> {
    multi.pending_doc.lock().unwrap().remove(window.label()).map(Into::into)
}

#[tauri::command]
fn app_take_external(window: tauri::WebviewWindow, multi: tauri::State<Multi>) -> Vec<String> {
    multi.ready.lock().unwrap().insert(window.label().to_string());
    multi.queued_ext.lock().unwrap().remove(window.label()).unwrap_or_default()
}

#[tauri::command]
fn app_launch_file() -> Option<String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    core::window::launch_files(&args, "").into_iter().next()
}

/// 外部（雙擊 .md、第二個實例）要開檔：交給目前的編輯視窗；前端還沒就緒就先排隊
fn deliver_external(app: &tauri::AppHandle, file: String) {
    let wins = app.webview_windows();
    let target = wins
        .iter()
        .find(|(_, w)| w.is_focused().unwrap_or(false) && core::window::is_editor_label(w.label()))
        .or_else(|| wins.iter().find(|(l, _)| l.as_str() == "main"))
        .or_else(|| wins.iter().find(|(l, _)| core::window::is_editor_label(l)))
        .map(|(_, w)| w.clone())
        .or_else(|| new_editor_window(app, None, None));
    let Some(w) = target else { return };
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_focus();
    let multi = app.state::<Multi>();
    if multi.ready.lock().unwrap().contains(w.label()) {
        let _ = app.emit_to(w.label(), "app:external", file);
    } else {
        multi.queued_ext.lock().unwrap().entry(w.label().to_string()).or_default().push(file);
    }
}

#[tauri::command]
fn doc_paths(window: tauri::WebviewWindow, multi: tauri::State<Multi>, list: Vec<String>) {
    multi.paths.lock().unwrap().report(window.label(), &list);
}

/// 若別的視窗已開著這個檔案：把那個視窗拉到前面並回傳 true
#[tauri::command]
fn doc_focus_if_open(app: tauri::AppHandle, window: tauri::WebviewWindow, multi: tauri::State<Multi>, path: String) -> bool {
    let hit = multi.paths.lock().unwrap().other_window_with(window.label(), &path, &|l| app.get_webview_window(l).is_some());
    let Some(w) = hit.and_then(|l| app.get_webview_window(&l)) else { return false };
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_focus();
    true
}

/// 連結關係圖：獨立視窗（用系統外框）。節點點擊後轉給開啟它的視窗
#[tauri::command]
fn graph_window(app: tauri::AppHandle, window: tauri::WebviewWindow, multi: tauri::State<Multi>, folder: String, current: Option<String>) -> bool {
    let label = multi.next_label("graph");
    let hash = core::window::graph_hash(&folder, current.as_deref());
    let script = format!("window.__FW_FRAME__='native';if(!location.hash)location.hash={};", core::json::quote(&format!("#{hash}")));
    let built = tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::App("index.html".into()))
        .title(crate::i18n::t("Flowriter 連結關係圖"))
        .inner_size(980.0, 700.0)
        .min_inner_size(480.0, 360.0)
        .initialization_script(script)
        .build();
    if built.is_err() {
        return false;
    }
    multi.graph_owner.lock().unwrap().insert(label, window.label().to_string());
    true
}

#[tauri::command]
fn graph_open(app: tauri::AppHandle, window: tauri::WebviewWindow, multi: tauri::State<Multi>, payload: serde_json::Value) {
    let owner = multi.graph_owner.lock().unwrap().get(window.label()).cloned().and_then(|l| app.get_webview_window(&l)).or_else(|| app.webview_windows().into_values().find(|w| w.label() != window.label() && core::window::is_editor_label(w.label())));
    let Some(ow) = owner else { return };
    let _ = ow.unminimize();
    let _ = ow.set_focus();
    let _ = app.emit_to(ow.label(), "graph:open", payload);
}

/// 收件匣浮動輸入窗：失去焦點就關閉
fn show_capture(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("inbox") {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let built = tauri::WebviewWindowBuilder::new(app, "inbox", tauri::WebviewUrl::App("index.html".into()))
        .title(crate::i18n::t("Flowriter 收件匣"))
        .inner_size(460.0, 168.0)
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(true)
        .initialization_script("window.__FW_FRAME__='none';if(!location.hash)location.hash='#inbox';")
        .build();
    if let Ok(w) = built {
        let w2 = w.clone();
        w.on_window_event(move |e| {
            if let tauri::WindowEvent::Focused(false) = e {
                let _ = w2.close();
            }
        });
    }
}

#[tauri::command]
fn inbox_show(app: tauri::AppHandle) {
    show_capture(&app);
}

#[tauri::command]
fn inbox_close(app: tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("inbox") {
        let _ = w.close();
    }
}

/// 註冊（或解除）全域快捷鍵。依序嘗試，第一個被占用就退而用後面的
#[tauri::command]
fn inbox_setup(app: tauri::AppHandle, multi: tauri::State<Multi>, enabled: bool) -> serde_json::Value {
    use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
    let mut cur = multi.inbox_accel.lock().unwrap();
    if let Some(old) = cur.take() {
        let _ = app.global_shortcut().unregister(old.as_str());
    }
    if !enabled {
        return serde_json::json!({ "ok": true, "accel": "" });
    }
    for a in core::window::INBOX_ACCELS {
        let accel = a.replace("CommandOrControl", "CmdOrCtrl");
        let ok = app
            .global_shortcut()
            .on_shortcut(accel.as_str(), |app, _s, ev| {
                if ev.state() == ShortcutState::Pressed {
                    show_capture(app);
                }
            })
            .is_ok();
        if ok {
            *cur = Some(accel);
            return serde_json::json!({ "ok": true, "accel": a });
        }
    }
    serde_json::json!({ "ok": false, "accel": "" })
}

/// `inkwell://` 本機圖片協定：只放行圖片副檔名
fn serve_local_image(req: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let build = |code: u16, mime: &str, body: Vec<u8>| {
        tauri::http::Response::builder().status(code).header("Content-Type", mime).header("Access-Control-Allow-Origin", "*").body(body).unwrap()
    };
    match core::window::local_image_request(req.uri().path()) {
        Some((p, mime)) => match std::fs::read(&p) {
            Ok(b) => build(200, mime, b),
            Err(_) => build(404, "text/plain", Vec::new()),
        },
        None => build(403, "text/plain", b"Forbidden".to_vec()),
    }
}

// ---------- 自動更新（GitHub Releases） ----------

struct UpdaterState {
    u: std::sync::Mutex<core::update::Updater>,
    release: std::sync::Mutex<Option<core::update::Release>>,
    file: std::sync::Mutex<Option<std::path::PathBuf>>,
}

#[derive(serde::Serialize, Clone)]
struct UpdateStatusDto {
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    percent: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    notes: Option<String>,
}

impl From<&core::update::Status> for UpdateStatusDto {
    fn from(s: &core::update::Status) -> Self {
        Self { state: s.state, version: s.version.clone(), percent: s.percent, message: s.message.clone(), notes: s.notes.clone() }
    }
}

/// 狀態變了就通知所有視窗
fn push_update(app: &tauri::AppHandle, s: &core::update::Status) {
    let _ = app.emit("update:status", UpdateStatusDto::from(s));
}

async fn fetch_latest() -> Result<Option<core::update::Release>, String> {
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(20)).user_agent("Flowriter-updater").build().map_err(|e| e.to_string())?;
    let resp = client
        .get(format!("https://api.github.com/repos/{}/releases/latest", core::update::REPO))
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("連線失敗：{e}"))?;
    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None); // 還沒有任何正式版
    }
    if !resp.status().is_success() {
        return Err(format!("檢查更新失敗（HTTP {}）", resp.status().as_u16()));
    }
    core::update::parse_release(&resp.text().await.map_err(|e| e.to_string())?)
}

fn start_check(app: &tauri::AppHandle, manual: bool) -> core::update::Status {
    let st = app.state::<UpdaterState>();
    let (go, cur) = {
        let mut u = st.u.lock().unwrap();
        (u.begin_check(manual), u.status.clone())
    };
    if go {
        push_update(app, &cur);
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let r = fetch_latest().await;
            let st = app.state::<UpdaterState>();
            if let Ok(Some(rel)) = &r {
                *st.release.lock().unwrap() = Some(rel.clone());
            }
            let cur = {
                let mut u = st.u.lock().unwrap();
                u.check_done(&app.package_info().version.to_string(), r);
                u.status.clone()
            };
            push_update(&app, &cur);
        });
    }
    cur
}

async fn download_asset(app: &tauri::AppHandle, asset: &core::update::Asset) -> Result<std::path::PathBuf, String> {
    use std::io::Write;
    const MAX: u64 = 500 * 1024 * 1024;
    if !core::update::asset_url_ok(&asset.url) {
        return Err("下載位址不在官方倉庫內，已取消".into());
    }
    let dir = std::env::temp_dir().join("Flowriter-update");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(&asset.name);
    let client = reqwest::Client::builder().user_agent("Flowriter-updater").build().map_err(|e| e.to_string())?;
    let mut resp = client.get(&asset.url).send().await.map_err(|e| format!("下載失敗：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下載失敗（HTTP {}）", resp.status().as_u16()));
    }
    let total = resp.content_length().unwrap_or(asset.size);
    if total > MAX {
        return Err("安裝檔過大，已取消".into());
    }
    let mut file = std::fs::File::create(&path).map_err(|e| e.to_string())?;
    let mut hasher = core::update::Sha256::new();
    let (mut done, mut last_pct) = (0u64, 255u8);
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("下載中斷：{e}"))? {
        done += chunk.len() as u64;
        if done > MAX {
            let _ = std::fs::remove_file(&path);
            return Err("安裝檔過大，已取消".into());
        }
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        hasher.update(&chunk);
        let cur = {
            let st = app.state::<UpdaterState>();
            let mut u = st.u.lock().unwrap();
            u.progress(done, total);
            u.status.clone()
        };
        if cur.percent.unwrap_or(0) != last_pct {
            last_pct = cur.percent.unwrap_or(0);
            push_update(app, &cur);
        }
    }
    drop(file);
    if let Some(want) = &asset.sha256 {
        if &hasher.finish_hex() != want {
            let _ = std::fs::remove_file(&path);
            return Err("檔案校驗失敗，已取消更新".into());
        }
    }
    Ok(path)
}

#[tauri::command]
fn update_status(st: tauri::State<UpdaterState>) -> UpdateStatusDto {
    UpdateStatusDto::from(&st.u.lock().unwrap().status)
}

#[tauri::command]
fn update_check(app: tauri::AppHandle) -> UpdateStatusDto {
    UpdateStatusDto::from(&start_check(&app, true))
}

#[tauri::command]
fn update_download(app: tauri::AppHandle, st: tauri::State<UpdaterState>) -> UpdateStatusDto {
    let (go, cur) = {
        let mut u = st.u.lock().unwrap();
        (u.begin_download(), u.status.clone())
    };
    if go {
        push_update(&app, &cur);
        let app2 = app.clone();
        tauri::async_runtime::spawn(async move {
            let st = app2.state::<UpdaterState>();
            let asset = st.release.lock().unwrap().as_ref().and_then(|r| core::update::pick_asset(r, std::env::consts::OS, std::env::consts::ARCH).cloned());
            let res = match asset {
                Some(a) => download_asset(&app2, &a).await,
                None => Err("找不到適合這個平台的安裝檔".to_string()),
            };
            let cur = {
                let mut u = st.u.lock().unwrap();
                match res {
                    Ok(p) => {
                        *st.file.lock().unwrap() = Some(p);
                        u.downloaded();
                    }
                    Err(e) => u.fail(&e),
                }
                u.status.clone()
            };
            push_update(&app2, &cur);
        });
    }
    UpdateStatusDto::from(&cur)
}

/// 重啟並安裝：有未儲存內容先確認，然後啟動安裝程式並結束
#[tauri::command]
async fn update_install(app: tauri::AppHandle) {
    use tauri_plugin_dialog::{MessageDialogButtons, MessageDialogKind};
    use tauri_plugin_opener::OpenerExt;
    let st = app.state::<UpdaterState>();
    let file = st.file.lock().unwrap().clone();
    let (true, Some(file)) = (st.u.lock().unwrap().can_install(), file) else { return };
    let any_dirty = app.state::<Guards>().0.lock().unwrap().values().any(|g| g.dirty);
    if any_dirty {
        let proceed = app
            .dialog()
            .message(crate::i18n::t("有尚未儲存的更改\n重啟更新會捨棄這些更改。"))
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancelCustom(crate::i18n::t("不儲存並更新"), crate::i18n::t("取消（我先儲存）")))
            .blocking_show();
        if !proceed {
            return;
        }
    }
    for g in app.state::<Guards>().0.lock().unwrap().values_mut() {
        g.force = true; // 略過關閉視窗時的詢問，交給安裝程式收尾
    }
    if app.opener().open_path(file.to_string_lossy(), None::<&str>).is_ok() {
        app.exit(0);
    }
}

// ---------- 毛玻璃、外框顏色、macOS 選單 ----------

fn win_build() -> u32 {
    static BUILD: std::sync::OnceLock<u32> = std::sync::OnceLock::new();
    *BUILD.get_or_init(|| {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            return std::process::Command::new("cmd")
                .args(["/C", "ver"])
                .creation_flags(0x0800_0000)
                .output()
                .ok()
                .and_then(|o| core::window::parse_win_build(&String::from_utf8_lossy(&o.stdout)))
                .unwrap_or(0);
        }
        #[cfg(not(windows))]
        0
    })
}

// ---------- 設備碼 ----------

/// 硬體序號裡常見的「廠商沒填」占位值
fn hw_bad(s: &str) -> bool {
    let t = s.trim().to_ascii_lowercase();
    t.is_empty()
        || t.len() < 4
        || t.chars().all(|c| c == 'f' || c == '0' || c == '-')
        || ["to be filled", "default string", "not specified", "not applicable", "system serial", "123456789", "unknown", "o.e.m", "none"].iter().any(|b| t.contains(b))
}

fn run_text(cmd: &str, args: &[&str]) -> String {
    let mut c = std::process::Command::new(cmd);
    c.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    c.output().map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default()
}

/// 取機器本身的硬體識別（主機板／BIOS 的 SMBIOS UUID 與序號）。這些寫在硬體裡，重灌系統、重裝軟體都不變；
/// 只有換主機板時才會變。讀不到時退回系統安裝識別（重灌系統會變）。
fn hw_parts() -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    #[cfg(windows)]
    {
        let t = run_text(
            "powershell",
            &["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_ComputerSystemProduct).UUID; (Get-CimInstance Win32_BaseBoard).SerialNumber; (Get-CimInstance Win32_BIOS).SerialNumber"],
        );
        out.extend(t.lines().map(|l| l.trim().to_string()).filter(|l| !hw_bad(l)));
        if out.is_empty() {
            let t = run_text("reg", &["query", r"HKLM\SOFTWARE\Microsoft\Cryptography", "/v", "MachineGuid"]);
            if let Some(g) = t.split_whitespace().last() {
                if !hw_bad(g) {
                    out.push(g.to_string());
                }
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let t = run_text("ioreg", &["-rd1", "-c", "IOPlatformExpertDevice"]);
        if let Some(l) = t.lines().find(|l| l.contains("IOPlatformUUID")) {
            if let Some(v) = l.split('"').nth(3) {
                if !hw_bad(v) {
                    out.push(v.to_string());
                }
            }
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        for p in ["/sys/class/dmi/id/product_uuid", "/sys/class/dmi/id/board_serial", "/etc/machine-id"] {
            if let Ok(v) = std::fs::read_to_string(p) {
                if !hw_bad(&v) {
                    out.push(v.trim().to_string());
                    if p.ends_with("product_uuid") {
                        break;
                    }
                }
            }
        }
    }
    out
}

/// 這台電腦的設備碼：FW-XXXX-XXXX-XXXX-XXXX。讀不到任何硬體識別時回傳空字串，由前端用本機隨機碼頂替。
#[tauri::command]
async fn device_id() -> String {
    static ID: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    if let Some(v) = ID.get() {
        return v.clone();
    }
    let parts = tauri::async_runtime::spawn_blocking(hw_parts).await.unwrap_or_default();
    if parts.is_empty() {
        return String::new();
    }
    let h = core::update::sha256_hex(format!("flowriter-device-v1|{}", parts.join("|")).as_bytes()).to_ascii_uppercase();
    let id = format!("FW-{}-{}-{}-{}", &h[0..4], &h[4..8], &h[8..12], &h[12..16]);
    let _ = ID.set(id.clone());
    id
}

#[tauri::command]
fn material_support() -> &'static str {
    core::window::material_support(std::env::consts::OS, win_build())
}

/// 開關系統毛玻璃。`kind`：acrylic | mica（只有 Windows 用）
#[tauri::command]
fn window_set_material(window: tauri::WebviewWindow, enabled: bool, kind: String) {
    let _ = (&window, enabled, &kind);
    #[cfg(windows)]
    if material_support() == "win" {
        let _ = window_vibrancy::clear_acrylic(&window);
        let _ = window_vibrancy::clear_mica(&window);
        if enabled {
            let _ = if kind == "mica" { window_vibrancy::apply_mica(&window, None) } else { window_vibrancy::apply_acrylic(&window, None) };
        }
    }
    #[cfg(target_os = "macos")]
    {
        let _ = window_vibrancy::clear_vibrancy(&window);
        if enabled {
            let _ = window_vibrancy::apply_vibrancy(&window, window_vibrancy::NSVisualEffectMaterial::UnderWindow, None, None);
        }
    }
}

/// 視窗底色與明暗主題（讓系統材質的明暗跟 App 主題一致；`system` 還原為跟隨系統）
#[tauri::command(rename_all = "camelCase")]
fn chrome_set(window: tauri::WebviewWindow, color: String, theme_source: Option<String>) {
    if let Some((r, g, b, a)) = core::window::parse_hex_color(&color) {
        let _ = window.set_background_color(Some(tauri::window::Color(r, g, b, a)));
    }
    if let Some(t) = theme_source {
        let theme = match t.as_str() {
            "light" => Some(tauri::Theme::Light),
            "dark" => Some(tauri::Theme::Dark),
            _ => None,
        };
        let _ = window.set_theme(theme);
    }
}

/// macOS 才有原生選單（Windows／Linux 與 Electron 版一樣不設）。快捷鍵交給頁面處理，所以選單項目不註冊加速鍵
#[cfg(target_os = "macos")]
fn build_mac_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let item = |id: &str, label: &str| MenuItemBuilder::with_id(id, label).build(app);
    let app_menu = SubmenuBuilder::new(app, "Flowriter").about(None).separator().hide().hide_others().show_all().separator().quit().build()?;
    let file = SubmenuBuilder::new(app, "檔案")
        .item(&item("file.new", "新建")?)
        .item(&item("file.open", "開啟…")?)
        .item(&item("file.openFolder", "開啟資料夾…")?)
        .separator()
        .item(&item("file.save", "儲存")?)
        .item(&item("file.saveAs", "另存為…")?)
        .separator()
        .item(&item("export.html", "匯出 HTML…")?)
        .item(&item("export.pdf", "匯出 PDF…")?)
        .item(&item("export.docx", "匯出 Word…")?)
        .item(&item("export.md", "匯出 Markdown…")?)
        .build()?;
    let edit = SubmenuBuilder::new(app, "編輯").item(&item("edit.undo", "復原")?).item(&item("edit.redo", "重做")?).separator().cut().copy().paste().select_all().build()?;
    let view = SubmenuBuilder::new(app, "檢視").fullscreen().build()?;
    let window = SubmenuBuilder::new(app, "視窗").minimize().maximize().build()?;
    app.set_menu(MenuBuilder::new(app).items(&[&app_menu, &file, &edit, &view, &window]).build()?)?;
    app.on_menu_event(|app, ev| {
        if let Some(w) = app.webview_windows().into_values().find(|w| w.is_focused().unwrap_or(false)) {
            let _ = app.emit_to(w.label(), "menu", ev.id().0.clone());
        }
    });
    Ok(())
}

// ---------- 匯出（存檔）與快取 ----------

#[derive(serde::Deserialize)]
#[serde(untagged)]
enum ExportData {
    Text(String),
    Bytes(Vec<u8>),
}

/// 批次匯出：直接寫到指定資料夾（不跳另存對話框），同名自動加編號
#[tauri::command]
fn export_write(dir: String, name: String, ext: String, data: ExportData) -> Option<String> {
    let path = core::unique_file(&dir, &name, &ext);
    let bytes = match data {
        ExportData::Text(t) => t.into_bytes(),
        ExportData::Bytes(b) => b,
    };
    std::fs::write(&path, bytes).ok()?;
    Some(path.to_string_lossy().into_owned())
}

/// 另存對話框＋寫檔；取消回 None
#[tauri::command]
async fn export_save(app: tauri::AppHandle, name: String, ext: String, filter_name: String, data: ExportData) -> Result<Option<String>, ()> {
    let Some(path) = app.dialog().file().set_file_name(format!("{name}.{ext}")).add_filter(filter_name, &[ext.as_str()]).blocking_save_file().and_then(|p| p.into_path().ok()) else {
        return Ok(None);
    };
    let bytes = match data {
        ExportData::Text(t) => t.into_bytes(),
        ExportData::Bytes(b) => b,
    };
    match std::fs::write(&path, bytes) {
        Ok(()) => Ok(Some(path.to_string_lossy().into_owned())),
        Err(_) => Ok(None),
    }
}

/// WebView2 的快取目錄（只有 Windows 有；其他平台沒有可清的目錄）
fn webview_cache_base(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    #[cfg(windows)]
    {
        return app.path().local_data_dir().ok().map(|d| d.join(&app.config().identifier).join("EBWebView").join("Default"));
    }
    #[cfg(not(windows))]
    {
        let _ = app;
        None
    }
}

#[tauri::command]
async fn cache_size(app: tauri::AppHandle) -> Result<u64, ()> {
    let Some(base) = webview_cache_base(&app) else { return Ok(0) };
    tauri::async_runtime::spawn_blocking(move || core::cache::cache_size(&base)).await.map_err(|_| ())
}

#[tauri::command]
async fn cache_clear(app: tauri::AppHandle) -> Result<serde_json::Value, ()> {
    let Some(base) = webview_cache_base(&app) else { return Ok(serde_json::json!({ "ok": true, "freed": 0, "before": 0 })) };
    let (before, freed) = tauri::async_runtime::spawn_blocking(move || core::cache::clear_cache(&base)).await.map_err(|_| ())?;
    Ok(serde_json::json!({ "ok": true, "freed": freed, "before": before }))
}

// ---------- 剪貼簿與區域截圖 ----------

fn rect_ok(x: f64, y: f64, w: f64, h: f64) -> bool {
    [x, y, w, h].iter().all(|n| n.is_finite()) && (1.0..=4000.0).contains(&w) && (1.0..=4000.0).contains(&h)
}

/// 截取本視窗中的一塊區域（座標是視窗內容的 CSS px），回傳 PNG 位元組；失敗回 None
fn capture_rect(window: &tauri::WebviewWindow, x: f64, y: f64, w: f64, h: f64) -> Option<Vec<u8>> {
    if !rect_ok(x, y, w, h) {
        return None;
    }
    // clip 用文件座標：把視口座標加上目前捲動位置
    let m = export_render::cdp(window, "Page.getLayoutMetrics", serde_json::json!({})).ok()?;
    let px = m.pointer("/cssVisualViewport/pageX").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let py = m.pointer("/cssVisualViewport/pageY").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let r = export_render::cdp(window, "Page.captureScreenshot", serde_json::json!({ "format": "png", "fromSurface": true, "clip": { "x": x + px, "y": y + py, "width": w, "height": h, "scale": 1 } })).ok()?;
    let bytes = core::base64::decode(r.get("data")?.as_str()?)?;
    (!bytes.is_empty()).then_some(bytes)
}

fn write_png_clipboard(app: &tauri::AppHandle, png: &[u8]) -> bool {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    if png.len() < 8 || png.len() > 30_000_000 {
        return false;
    }
    match tauri::image::Image::from_bytes(png) {
        Ok(img) => app.clipboard().write_image(&img).is_ok(),
        Err(_) => false,
    }
}

/// 只截圖：回傳 PNG；失敗回空內容（轉接層會把空內容當成 null）
#[tauri::command]
async fn clip_capture(window: tauri::WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> tauri::ipc::Response {
    tauri::ipc::Response::new(capture_rect(&window, x, y, width, height).unwrap_or_default())
}

#[tauri::command]
async fn clip_region(app: tauri::AppHandle, window: tauri::WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> bool {
    match capture_rect(&window, x, y, width, height) {
        Some(png) => write_png_clipboard(&app, &png),
        None => false,
    }
}

#[tauri::command]
fn clip_png(app: tauri::AppHandle, data: Vec<u8>) -> bool {
    write_png_clipboard(&app, &data)
}

/// 剪貼簿收集：使用者手動開啟才輪詢；每次開關換一個世代，舊的輪詢自己退出
#[derive(Default)]
struct ClipWatch(std::sync::atomic::AtomicU64);

#[tauri::command]
fn clip_watch(app: tauri::AppHandle, window: tauri::WebviewWindow, st: tauri::State<ClipWatch>, on: bool) -> bool {
    use std::sync::atomic::Ordering;
    use tauri_plugin_clipboard_manager::ClipboardExt;
    let gen = st.0.fetch_add(1, Ordering::SeqCst) + 1;
    if !on {
        return true;
    }
    let label = window.label().to_string();
    // 開啟當下已在剪貼簿的內容不收，避免把舊的機密收進來
    let mut last = app.clipboard().read_text().unwrap_or_default();
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(700));
        let st = app.state::<ClipWatch>();
        if st.0.load(Ordering::SeqCst) != gen || app.get_webview_window(&label).is_none() {
            return;
        }
        let t = app.clipboard().read_text().unwrap_or_default();
        if !t.is_empty() && t != last {
            last = t.clone();
            let _ = app.emit_to(label.as_str(), "clip", t.chars().take(20000).collect::<String>());
        }
    });
    true
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            // 已經開著時又被啟動（雙擊 .md、再點捷徑）：把檔案交給現有視窗，並把視窗拉到前面
            let files = core::window::launch_files(&argv, &cwd);
            if files.is_empty() {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.unminimize();
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            for f in files {
                deliver_external(app, f);
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .register_uri_scheme_protocol("inkwell", |_ctx, req| serve_local_image(&req))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Collab::default())
        .manage(ClipWatch::default())
        .manage(native_run::NativeActive::default())
        .manage(Guards::default())
        .manage(Sticky::default())
        .manage(Multi::new())
        .manage(UpdaterState { u: std::sync::Mutex::new(core::update::Updater::new(tauri::is_dev())), release: Default::default(), file: Default::default() })
        .on_window_event(|window, event| {
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => handle_close_requested(window, api),
                tauri::WindowEvent::Destroyed => {
                    let app = window.app_handle();
                    app.state::<Multi>().forget(window.label());
                    app.state::<Guards>().0.lock().unwrap().remove(window.label());
                }
                _ => {}
            }
        })
        .setup(|app| {
            // 資料根目錄：預設是 Tauri 的 app data 資料夾。要與 Electron 版共用快照，
            // 可設環境變數 FLOWRITER_DATA_DIR 指到 Electron 的 userData（%APPDATA%\\Flowiter）。
            // 搬家後的位置寫在 <appData>/Flowriter-boot.json（與 Electron 版同名同格式）
            let moved = app
                .path()
                .data_dir()
                .ok()
                .and_then(|d| std::fs::read_to_string(d.join("Flowriter-boot.json")).ok())
                .and_then(|t| core::backup::read_boot_pointer(&t))
                .map(std::path::PathBuf::from)
                .filter(|p| p.is_dir());
            let root = std::env::var_os("FLOWRITER_DATA_DIR")
                .map(std::path::PathBuf::from)
                .or(moved)
                .unwrap_or_else(|| app.path().app_data_dir().expect("app data dir"));
            // sidecar 金鑰：第一次使用時產生的隨機 32 位元組，存在資料根目錄的 sidecar.key（與 Electron 版同名同格式）
            let key = core::store::load_or_create_key(&root.join("sidecar.key").to_string_lossy(), &|| {
                use aes_gcm::aead::OsRng;
                use aes_gcm::KeyInit;
                aes_gcm::Aes256Gcm::generate_key(OsRng).into()
            })
            .expect("sidecar key");
            app.manage(Gcm::from_key(&key));
            app.manage(DataRoot(root.clone()));
            app.manage(core::Capsules::new(&root));
            app.manage(core::Drawer::new(&root));
            app.manage(core::History::new(root));
            #[cfg(target_os = "macos")]
            build_mac_menu(app)?;
            // 啟動 10 秒後檢查一次，之後每 6 小時一次（開發模式不檢查）
            if !tauri::is_dev() {
                let h = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(10));
                    loop {
                        start_check(&h, false);
                        std::thread::sleep(std::time::Duration::from_secs(6 * 60 * 60));
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            sql_query::sql_query,
            sheet_io::sheet_fetch,
            sheet_io::sheet_pick_path,
            sheet_io::sheet_import,
            sheet_io::sheet_export,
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
            path_remove,
            path_move,
            path_copy,
            docs_merge,
            export_write,
            folder_list_all,
            folder_search,
            folder_ask,
            collab_host,
            collab_join,
            collab_push,
            collab_presence,
            collab_stop,
            image_save,
            file_create_bundle,
            folder_create,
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
            replay_read,
            seal_read,
            seal_write,
            replay_write,
            locks_read,
            locks_write,
            voice_read,
            voice_write,
            voice_save,
            voice_load,
            voice_delete,
            ai_rewrite,
            ai_test,
            ai_balance,
            imagehost_upload,
            voice_transcribe,
            data_location,
            data_backup,
            data_restore,
            data_move_dir,
            data_relaunch,
            git_status,
            git_init,
            git_remote,
            git_pull,
            git_sync,
            music_state,
            music_set_dir,
            music_import,
            music_scan,
            music_fetch_playlist,
            music_read,
            music_save_playlists,
            music_remove_track,
            music_cover,
            music_cover_data,
            ambient_list,
            ambient_read,
            ambient_import,
            ambient_remove,
            inbox_path,
            inbox_append,
            graph_build,
            doc_dirty,
            set_ui_lang,
            set_app_icon,
            set_file_icon,
            win_force_close,
            win_close,
            win_minimize,
            win_toggle_maximize,
            win_drag,
            win_fullscreen,
            win_splash,
            window_sticky,
            dialog_confirm,
            dialog_ask3,
            app_version,
            shell_external,
            shell_reveal,
            win_new,
            win_detach,
            win_drop_tab,
            app_initial_doc,
            app_take_external,
            app_launch_file,
            doc_paths,
            doc_focus_if_open,
            graph_window,
            graph_open,
            inbox_show,
            inbox_close,
            inbox_setup,
            update_status,
            device_id,
            update_check,
            update_download,
            update_install,
            material_support,
            window_set_material,
            chrome_set,
            export_save,
            clip_capture,
            native_run::native_run,
            toolchain::toolchain_status,
            toolchain::toolchain_install,
            toolchain::toolchain_remove,
            toolchain::toolchain_dir,
            native_run::native_stop,
            clip_region,
            clip_png,
            clip_watch,
            export_render::export_pdf,
            export_render::export_print,
            export_render::export_image,
            export_render::export_cards,
            cache_size,
            cache_clear,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Flowriter");
}
