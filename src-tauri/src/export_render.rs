//! 匯出渲染（PDF／列印／長圖／輪播圖）。
//! Windows：隱藏的 WebView2 視窗載入匯出用 HTML，經 DevTools Protocol 取得 PDF／截圖。
//! 其他平台尚未實作，會回報錯誤。

use flowriter_core as core;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;
use std::time::Duration;
use tauri::{WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;

static SEQ: AtomicUsize = AtomicUsize::new(0);

/// 執行一個 CDP 方法並回傳結果 JSON（只有 Windows 可用）
#[cfg(windows)]
pub(crate) fn cdp(win: &WebviewWindow, method: &str, params: Value) -> Result<Value, String> {
    use windows::core::HSTRING;
    let (tx, rx) = mpsc::channel::<Result<String, String>>();
    let (m, p) = (HSTRING::from(method), HSTRING::from(params.to_string()));
    win.with_webview(move |wv| unsafe {
        let core = match wv.controller().CoreWebView2() {
            Ok(c) => c,
            Err(e) => {
                let _ = tx.send(Err(e.to_string()));
                return;
            }
        };
        let tx2 = tx.clone();
        let handler = webview2_com::CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |res: windows::core::Result<()>, json: String| {
            let _ = tx2.send(res.map(|_| json).map_err(|e| e.to_string()));
            Ok(())
        }));
        if let Err(e) = core.CallDevToolsProtocolMethod(&m, &p, &handler) {
            let _ = tx.send(Err(e.to_string()));
        }
    })
    .map_err(|e| e.to_string())?;
    let raw = rx.recv_timeout(Duration::from_secs(90)).map_err(|_| "渲染逾時".to_string())??;
    serde_json::from_str(&raw).map_err(|e| e.to_string())
}

#[cfg(not(windows))]
pub(crate) fn cdp(_win: &WebviewWindow, _method: &str, _params: Value) -> Result<Value, String> {
    Err("此平台尚未支援匯出渲染".into())
}

struct Page {
    win: WebviewWindow,
    file: std::path::PathBuf,
}

impl Page {
    /// 把 HTML 寫成暫存檔並載入到新視窗；載入完成才回傳
    fn open(app: &tauri::AppHandle, html: &str, w: u32, h: u32, visible: bool) -> Result<Page, String> {
        let n = SEQ.fetch_add(1, Ordering::Relaxed);
        let file = std::env::temp_dir().join(format!("inkwell-export-{}-{n}.html", std::process::id()));
        std::fs::write(&file, html).map_err(|e| e.to_string())?;
        let url = tauri::Url::from_file_path(&file).map_err(|_| "暫存檔路徑無效".to_string())?;
        let (tx, rx) = mpsc::channel::<()>();
        let tx = std::sync::Mutex::new(tx);
        let mut b = WebviewWindowBuilder::new(app, format!("export-{n}"), WebviewUrl::External(url))
            .inner_size(w as f64, h as f64)
            .visible(visible)
            .focused(visible)
            .on_page_load(move |_, p| {
                if matches!(p.event(), tauri::webview::PageLoadEvent::Finished) {
                    if let Ok(t) = tx.lock() {
                        let _ = t.send(());
                    }
                }
            });
        if visible {
            b = b.title(crate::i18n::t("列印")).decorations(true);
        } else {
            b = b.decorations(false).skip_taskbar(true);
        }
        let win = b.build().map_err(|e| e.to_string())?;
        let page = Page { win, file };
        rx.recv_timeout(Duration::from_secs(30)).map_err(|_| "頁面載入逾時".to_string())?;
        page.eval("document.fonts.ready.then(() => true)")?;
        Ok(page)
    }

    /// 執行 JS 並取回值（會等 Promise）
    fn eval(&self, expr: &str) -> Result<Value, String> {
        let r = cdp(&self.win, "Runtime.evaluate", json!({ "expression": expr, "returnByValue": true, "awaitPromise": true }))?;
        if let Some(ex) = r.get("exceptionDetails") {
            return Err(format!("頁面腳本錯誤：{ex}"));
        }
        Ok(r.pointer("/result/value").cloned().unwrap_or(Value::Null))
    }

    fn metrics(&self, w: u32, h: u32) -> Result<(), String> {
        cdp(&self.win, "Emulation.setDeviceMetricsOverride", json!({ "width": w, "height": h, "deviceScaleFactor": 1, "mobile": false }))?;
        Ok(())
    }

    fn png(&self, w: u32, h: u32) -> Result<Vec<u8>, String> {
        let r = cdp(&self.win, "Page.captureScreenshot", json!({ "format": "png", "fromSurface": true, "captureBeyondViewport": true, "clip": { "x": 0, "y": 0, "width": w, "height": h, "scale": 1 } }))?;
        let b64 = r.get("data").and_then(|v| v.as_str()).ok_or("沒有取得截圖")?;
        let bytes = core::base64::decode(b64).ok_or("截圖資料無效")?;
        if bytes.is_empty() {
            return Err("產生的圖片是空的".into());
        }
        Ok(bytes)
    }
}

impl Drop for Page {
    fn drop(&mut self) {
        let _ = self.win.destroy();
        let _ = std::fs::remove_file(&self.file);
    }
}

fn pick_save(app: &tauri::AppHandle, name: &str, ext: &str, label: &str) -> Option<std::path::PathBuf> {
    app.dialog().file().set_file_name(format!("{name}.{ext}")).add_filter(label, &[ext]).blocking_save_file().and_then(|p| p.into_path().ok())
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(0.0)
}

#[tauri::command]
pub async fn export_pdf(app: tauri::AppHandle, name: String, html: String, header: Option<String>, footer: Option<String>, dir: Option<String>) -> Result<Option<String>, String> {
    let path = match &dir {
        Some(d) => core::unique_file(d, &name, "pdf"),
        None => match pick_save(&app, &name, "pdf", "PDF") {
            Some(p) => p,
            None => return Ok(None),
        },
    };
    tauri::async_runtime::spawn_blocking(move || {
        let page = Page::open(&app, &html, 900, 1200, false)?;
        let mut p = json!({ "preferCSSPageSize": true, "printBackground": true, "transferMode": "ReturnAsBase64" });
        if header.is_some() || footer.is_some() {
            p["displayHeaderFooter"] = json!(true);
            p["headerTemplate"] = json!(header.unwrap_or_else(|| "<div></div>".into()));
            p["footerTemplate"] = json!(footer.unwrap_or_else(|| "<div></div>".into()));
        }
        let r = cdp(&page.win, "Page.printToPDF", p)?;
        let b64 = r.get("data").and_then(|v| v.as_str()).ok_or("沒有取得 PDF")?;
        let bytes = core::base64::decode(b64).ok_or("PDF 資料無效")?;
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 列印：開一個可見的視窗並叫出系統列印對話框；視窗由使用者關閉，關閉時清掉暫存檔
#[tauri::command]
pub async fn export_print(app: tauri::AppHandle, html: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let page = Page::open(&app, &html, 900, 700, true)?;
        let file = page.file.clone();
        let win = page.win.clone();
        std::mem::forget(page); // 交給視窗事件清理，不在這裡 destroy
        win.on_window_event(move |e| {
            if matches!(e, tauri::WindowEvent::Destroyed) {
                let _ = std::fs::remove_file(&file);
            }
        });
        match win.print() {
            Ok(()) => Ok(json!({ "ok": true, "reason": "" })),
            Err(e) => {
                let _ = win.destroy();
                Ok(json!({ "ok": false, "reason": e.to_string() }))
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn export_image(app: tauri::AppHandle, name: String, html: String, width: f64, dir: Option<String>) -> Result<Option<String>, String> {
    let path = match &dir {
        Some(d) => core::unique_file(d, &name, "png"),
        None => match pick_save(&app, &name, "png", "PNG") {
            Some(p) => p,
            None => return Ok(None),
        },
    };
    tauri::async_runtime::spawn_blocking(move || {
        let w = core::export::image_width(width);
        let page = Page::open(&app, &html, w, 1400, false)?;
        page.metrics(w, 1400)?;
        std::thread::sleep(Duration::from_millis(300));
        let total = (num(&page.eval("Math.ceil(document.documentElement.scrollHeight)")?) as u32).clamp(1, 30000);
        page.metrics(w, total)?;
        std::thread::sleep(Duration::from_millis(200));
        let bytes = page.png(w, total)?;
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Deserialize)]
pub struct Card {
    html: String,
}

#[tauri::command]
pub async fn export_cards(app: tauri::AppHandle, name: String, cards: Vec<Card>, width: f64, height: f64, mode: String) -> Result<Option<Value>, String> {
    let lens: Vec<usize> = cards.iter().map(|c| c.html.chars().count()).collect();
    if !core::export::cards_ok(&lens, width, height) {
        return Ok(None);
    }
    let base = core::export::card_base(&name);
    let zip = mode == "zip";
    let target = if zip {
        match pick_save(&app, &format!("{base}-cards"), "zip", "ZIP") {
            Some(p) => p,
            None => return Ok(None),
        }
    } else {
        match app.dialog().file().set_title(crate::i18n::t("選擇要放輪播圖 PNG 的資料夾")).blocking_pick_folder().and_then(|p| p.into_path().ok()) {
            Some(p) => p,
            None => return Ok(None),
        }
    };
    tauri::async_runtime::spawn_blocking(move || {
        let (w, h) = (width as u32, height as u32);
        let total = cards.len();
        let mut files: Vec<(String, Vec<u8>)> = Vec::new();
        let mut overflow: Vec<usize> = Vec::new();
        for (i, c) in cards.iter().enumerate() {
            let page = Page::open(&app, &c.html, w, h, false)?;
            page.metrics(w, h)?;
            std::thread::sleep(Duration::from_millis(250));
            let over = page.eval("(() => { const b = document.querySelector('.card-body'); return !!b && b.scrollHeight > b.clientHeight + 2 })()")?;
            if over.as_bool().unwrap_or(false) {
                overflow.push(i + 1);
            }
            files.push((core::export::card_file_name(&base, i, total), page.png(w, h)?));
        }
        let first = if zip {
            use chrono::{Datelike, Timelike};
            let n = chrono::Local::now();
            let (t, d) = core::export::dos_datetime(n.year() as i64, n.month(), n.day(), n.hour(), n.minute(), n.second());
            let entries: Vec<core::export::ZipEntry> = files.into_iter().map(|(name, data)| core::export::ZipEntry { name, data }).collect();
            let z = core::export::zip_store(&entries, t, d)?;
            std::fs::write(&target, z).map_err(|e| e.to_string())?;
            target.clone()
        } else {
            let mut first = target.clone();
            for (i, (fname, data)) in files.iter().enumerate() {
                let p = target.join(fname);
                std::fs::write(&p, data).map_err(|e| e.to_string())?;
                if i == 0 {
                    first = p;
                }
            }
            first
        };
        Ok(Some(json!({ "path": first.to_string_lossy(), "count": total, "overflow": overflow })))
    })
    .await
    .map_err(|e| e.to_string())?
}
