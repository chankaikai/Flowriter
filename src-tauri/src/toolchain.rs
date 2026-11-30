//! 便攜工具包（編譯器／解釋器）的狀態、下載、解壓與移除。
//! 工具包放在 `<應用資料夾>/toolchains/<id>/`，由倉庫的 `toolchains` Release 提供（見 .github/workflows/toolchains.yml）。
//! 使用者也可以自己下載 zip，解壓到同樣的位置（資料夾名稱就是 id），不必經過應用程式。

use flowriter_core::toolchain as tc;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};

static BUSY: AtomicBool = AtomicBool::new(false);
const MAX_ZIP: u64 = 1024 * 1024 * 1024;
const MAX_UNPACKED: u64 = 3 * 1024 * 1024 * 1024;

pub fn root(app: &AppHandle) -> PathBuf {
    app.path().app_local_data_dir().unwrap_or_else(|_| std::env::temp_dir()).join("toolchains")
}

fn exe_of(root: &Path, id: &str) -> Option<PathBuf> {
    let p = root.join(id).join(tc::known(id)?.exe);
    p.is_file().then_some(p)
}

fn version_of(root: &Path, id: &str) -> Option<String> {
    let t = std::fs::read_to_string(root.join(id).join("installed.json")).ok()?;
    let v: Value = serde_json::from_str(&t).ok()?;
    v.get("version").and_then(|x| x.as_str()).map(|s| s.chars().take(40).collect())
}

fn supported() -> bool {
    tc::supported(std::env::consts::OS, std::env::consts::ARCH)
}

#[tauri::command]
pub fn toolchain_status(app: AppHandle) -> Value {
    let r = root(&app);
    let tools: Vec<Value> = tc::KNOWN
        .iter()
        .map(|k| {
            let installed = exe_of(&r, k.id).is_some();
            json!({ "id": k.id, "name": k.name, "langs": k.langs, "requires": k.requires, "installed": installed, "version": if installed { version_of(&r, k.id) } else { None } })
        })
        .collect();
    json!({ "supported": supported(), "dir": r.to_string_lossy(), "page": tc::releases_page(), "busy": BUSY.load(Ordering::SeqCst), "tools": tools })
}

fn progress(app: &AppHandle, id: &str, phase: &str, done: u64, total: u64) {
    let _ = app.emit("toolchain:progress", json!({ "id": id, "phase": phase, "done": done, "total": total }));
}

async fn fetch_manifest(client: &reqwest::Client) -> Result<Vec<tc::Tool>, String> {
    let resp = client.get(tc::manifest_url()).send().await.map_err(|e| format!("連不上 GitHub：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("找不到工具包清單（HTTP {}）。可能還沒有發佈 toolchains 這個 Release", resp.status().as_u16()));
    }
    let body = resp.text().await.map_err(|e| e.to_string())?;
    tc::parse_manifest(&body)
}

async fn download(app: &AppHandle, client: &reqwest::Client, t: &tc::Tool, dest: &Path) -> Result<(), String> {
    use std::io::Write;
    let url = tc::file_url(&t.file);
    let mut resp = client.get(&url).send().await.map_err(|e| format!("下載失敗：{e}"))?;
    if !resp.status().is_success() {
        return Err(format!("下載失敗（HTTP {}）", resp.status().as_u16()));
    }
    let total = resp.content_length().unwrap_or(t.size);
    if total > MAX_ZIP {
        return Err("檔案過大，已取消".into());
    }
    let mut f = std::fs::File::create(dest).map_err(|e| e.to_string())?;
    let mut h = flowriter_core::update::Sha256::new();
    let (mut done, mut last) = (0u64, 0u64);
    while let Some(chunk) = resp.chunk().await.map_err(|e| format!("下載中斷：{e}"))? {
        done += chunk.len() as u64;
        if done > MAX_ZIP {
            return Err("檔案過大，已取消".into());
        }
        f.write_all(&chunk).map_err(|e| e.to_string())?;
        h.update(&chunk);
        if done - last >= 512 * 1024 {
            last = done;
            progress(app, &t.id, "download", done, total);
        }
    }
    drop(f);
    if h.finish_hex() != t.sha256 {
        return Err("檔案校驗失敗（sha256 不符），已取消".into());
    }
    Ok(())
}

fn unzip(zip_path: &Path, dest: &Path) -> Result<(), String> {
    let f = std::fs::File::open(zip_path).map_err(|e| e.to_string())?;
    let mut ar = zip::ZipArchive::new(f).map_err(|e| format!("壓縮檔損壞：{e}"))?;
    let mut total = 0u64;
    for i in 0..ar.len() {
        let mut e = ar.by_index(i).map_err(|e| e.to_string())?;
        let Some(rel) = e.enclosed_name() else { continue }; // 擋掉 ../ 與絕對路徑
        total += e.size();
        if total > MAX_UNPACKED {
            return Err("解壓後過大，已取消".into());
        }
        let out = dest.join(rel);
        if e.is_dir() {
            std::fs::create_dir_all(&out).map_err(|e| e.to_string())?;
        } else {
            if let Some(p) = out.parent() {
                std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
            }
            let mut o = std::fs::File::create(&out).map_err(|e| e.to_string())?;
            std::io::copy(&mut e, &mut o).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

async fn install_one(app: &AppHandle, client: &reqwest::Client, manifest: &[tc::Tool], id: &str) -> Result<(), String> {
    let r = root(app);
    if exe_of(&r, id).is_some() {
        return Ok(());
    }
    let t = manifest.iter().find(|t| t.id == id).ok_or_else(|| format!("清單裡沒有「{id}」"))?;
    let work = r.join(".download");
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let zip_path = work.join(format!("{}.part", t.file));
    let res = download(app, client, t, &zip_path).await;
    if let Err(e) = res {
        let _ = std::fs::remove_file(&zip_path);
        return Err(e);
    }
    progress(app, id, "unpack", 0, 0);
    let (z2, r2, id2, ver) = (zip_path.clone(), r.clone(), id.to_string(), t.version.clone());
    let res = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let tmp = r2.join(format!(".{id2}.tmp"));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
        if let Err(e) = unzip(&z2, &tmp) {
            let _ = std::fs::remove_dir_all(&tmp);
            return Err(e);
        }
        std::fs::write(tmp.join("installed.json"), json!({ "id": id2, "version": ver }).to_string()).map_err(|e| e.to_string())?;
        let target = r2.join(&id2);
        let _ = std::fs::remove_dir_all(&target);
        std::fs::rename(&tmp, &target).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?;
    let _ = std::fs::remove_file(&zip_path);
    res?;
    if exe_of(&r, id).is_none() {
        return Err("解壓完成，但找不到主程式（工具包的資料夾結構不對）".into());
    }
    progress(app, id, "done", 0, 0);
    Ok(())
}

/// 安裝某個工具（相依的一併裝）。同一時間只允許一個安裝在跑
#[tauri::command]
pub async fn toolchain_install(app: AppHandle, id: String) -> Result<(), String> {
    if !supported() {
        return Err("目前只有 Windows 提供免安裝工具包".into());
    }
    if tc::known(&id).is_none() {
        return Err("不認得的工具".into());
    }
    if BUSY.swap(true, Ordering::SeqCst) {
        return Err("已經有一個下載在進行".into());
    }
    let res = async {
        let client = reqwest::Client::builder().user_agent("Flowriter-toolchain").build().map_err(|e| e.to_string())?;
        let manifest = fetch_manifest(&client).await?;
        for dep in tc::install_order(&id) {
            install_one(&app, &client, &manifest, dep).await?;
        }
        Ok::<(), String>(())
    }
    .await;
    BUSY.store(false, Ordering::SeqCst);
    if let Err(e) = &res {
        progress(&app, &id, "error", 0, 0);
        let _ = app.emit("toolchain:error", json!({ "id": id, "message": e }));
    }
    res
}

#[tauri::command]
pub fn toolchain_remove(app: AppHandle, id: String) -> Result<(), String> {
    if tc::known(&id).is_none() {
        return Err("不認得的工具".into());
    }
    // 其他已安裝的工具若依賴它（Rust 要 Zig），先擋下
    let r = root(&app);
    if let Some(d) = tc::KNOWN.iter().find(|k| k.requires.contains(&id.as_str()) && exe_of(&r, k.id).is_some()) {
        return Err(format!("「{}」需要它，請先移除「{}」", d.name, d.name));
    }
    let dir = r.join(&id);
    if dir.starts_with(&r) && dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn toolchain_dir(app: AppHandle) -> String {
    let r = root(&app);
    let _ = std::fs::create_dir_all(&r);
    r.to_string_lossy().into_owned()
}
