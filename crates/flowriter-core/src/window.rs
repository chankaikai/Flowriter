//! 視窗行為的純邏輯：關閉詢問的狀態機、外部連結白名單、對話框文字截長、「釘住小視窗」的尺寸。
//! 對應 `src/main/index.ts` 的 close 處理、`openExternalSafe`、`dialog:confirm`、`window:sticky`。
//! 真正彈對話框、關視窗由外殼做；這裡只決定「下一步要做什麼」，所以能完整測試。

/// 只允許 http(s) 與 mailto（避免 `file:`、`javascript:` 之類被點開）
pub fn open_external_ok(url: &str) -> bool {
    let l = url.to_lowercase();
    l.starts_with("http:") || l.starts_with("https:") || l.starts_with("mailto:")
}

/// 每個視窗各自的狀態
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Guard {
    pub dirty: bool,
    pub force: bool,
    pub closing: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseStep {
    /// 直接關（不攔截）
    Proceed,
    /// 攔下，問「要退出嗎？」
    AskQuit,
    /// 攔下，問「要先儲存嗎？」
    AskSave,
    /// 攔下，什麼都不做（已經在詢問中）
    Ignore,
}

/// 收到關閉請求
pub fn close_requested(g: &mut Guard, window_count: usize) -> CloseStep {
    if g.force {
        return CloseStep::Proceed;
    }
    if g.closing {
        return CloseStep::Ignore;
    }
    g.closing = true;
    if !g.dirty && window_count > 1 {
        // 還有其他視窗：直接關這一個，不必問是否退出
        g.closing = false;
        g.force = true;
        return CloseStep::Proceed;
    }
    if !g.dirty {
        CloseStep::AskQuit
    } else {
        CloseStep::AskSave
    }
}

/// 「要退出嗎？」的回答；回傳是否真的關閉
pub fn answer_quit(g: &mut Guard, quit: bool) -> bool {
    g.closing = false;
    if quit {
        g.force = true;
    }
    quit
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SaveAnswer {
    Save,
    Discard,
    Cancel,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SaveAction {
    /// 通知畫面「全部儲存後離開」
    SaveAllAndQuit,
    /// 捨棄更改並關閉
    CloseNow,
    Nothing,
}

pub fn answer_save(g: &mut Guard, a: SaveAnswer) -> SaveAction {
    g.closing = false;
    match a {
        SaveAnswer::Save => SaveAction::SaveAllAndQuit,
        SaveAnswer::Discard => {
            g.force = true;
            SaveAction::CloseNow
        }
        SaveAnswer::Cancel => SaveAction::Nothing,
    }
}

/// `dialog:confirm` 的文字限制：標題 400 字、說明 1600 字，按鈕文字空白時用預設
pub fn confirm_texts(message: &str, detail: Option<&str>, ok: Option<&str>, cancel: Option<&str>) -> (String, Option<String>, String, String) {
    let pick = |v: Option<&str>, d: &str| v.filter(|s| !s.is_empty()).unwrap_or(d).to_string();
    (message.chars().take(400).collect(), detail.filter(|s| !s.is_empty()).map(|s| s.chars().take(1600).collect()), pick(ok, "確定"), pick(cancel, "取消"))
}

/// 釘住成小視窗：縮到原視窗右上角（寬 400、高 560，距右邊 20），`scale` 為螢幕縮放（實體像素）。回傳 (x, y, w, h)
pub fn sticky_bounds(x: i32, y: i32, w: u32, scale: f64) -> (i32, i32, u32, u32) {
    let sw = (400.0 * scale).round() as u32;
    let sh = (560.0 * scale).round() as u32;
    let right_gap = (420.0 * scale).round() as i64;
    let dx = (w as i64 - right_gap).max(0) as i32;
    (x + dx, y, sw, sh)
}

// ---------- 多視窗 ----------

use std::collections::{HashMap, HashSet};

/// 編輯視窗（主視窗與分頁拖出的視窗）；圖譜、收件匣是輔助視窗，不參與「要不要詢問退出」的計數
pub fn is_editor_label(label: &str) -> bool {
    label == "main" || (label.len() > 1 && label.starts_with('w') && label[1..].chars().all(|c| c.is_ascii_digit()))
}

/// JS `encodeURIComponent`
pub fn encode_component(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// JS `decodeURIComponent`；格式錯誤或不是 UTF-8 時回傳 None
pub fn decode_component(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let h = (*b.get(i + 1)? as char).to_digit(16)?;
            let l = (*b.get(i + 2)? as char).to_digit(16)?;
            out.push((h * 16 + l) as u8);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `inkwell://local/<encodeURIComponent(絕對路徑)>` 的請求路徑 → (檔案路徑, MIME)。
/// 只放行圖片副檔名（不含 ico），其餘回 None（外殼回 403）。`uri_path` 例如 `/local/C%3A%5Cimg%5Ca.png`
pub fn local_image_request(uri_path: &str) -> Option<(String, &'static str)> {
    let rest = uri_path.strip_prefix('/')?;
    let encoded = rest.split_once('/').map(|(_, r)| r).unwrap_or(rest);
    let path = decode_component(encoded)?;
    let mime = crate::fs::image_mime(&path).filter(|m| *m != "image/x-icon")?;
    Some((path, mime))
}

/// 每個視窗目前開著的檔案：同一個檔案只允許在一個視窗／分頁裡開啟
#[derive(Default)]
pub struct OpenPaths {
    by_window: HashMap<String, HashSet<String>>,
    case_insensitive: bool,
}

impl OpenPaths {
    /// Windows 的路徑不分大小寫
    pub fn new(case_insensitive: bool) -> Self {
        Self { by_window: HashMap::new(), case_insensitive }
    }
    fn key(&self, p: &str) -> String {
        let n = p.replace('\\', "/");
        if self.case_insensitive { n.to_lowercase() } else { n }
    }
    /// 回報某視窗開著的檔案（最多 200 筆、每筆少於 1024 字）
    pub fn report(&mut self, window: &str, list: &[String]) {
        let set = list.iter().filter(|p| p.len() < 1024).take(200).map(|p| self.key(p)).collect();
        self.by_window.insert(window.to_string(), set);
    }
    /// 別的視窗已開著這個檔案就回傳那個視窗（呼叫端負責把它拉到前面）
    pub fn other_window_with(&self, requester: &str, path: &str, alive: &dyn Fn(&str) -> bool) -> Option<String> {
        if path.is_empty() {
            return None;
        }
        let k = self.key(path);
        let mut labels: Vec<&String> = self.by_window.keys().collect();
        labels.sort();
        labels.into_iter().find(|l| l.as_str() != requester && self.by_window[*l].contains(&k) && alive(l)).cloned()
    }
    pub fn forget(&mut self, window: &str) {
        self.by_window.remove(window);
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct WinRect {
    pub label: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub visible: bool,
    pub minimized: bool,
}

/// 分頁放在別的視窗的標題列＋分頁列範圍（上緣往下 260：含選單列、功能區與分頁列，功能區展開時分頁列在 200 上下）就併進去
pub fn find_drop_target(wins: &[WinRect], from: &str, x: f64, y: f64) -> Option<String> {
    wins.iter().find(|w| w.label != from && w.visible && !w.minimized && x >= w.x && x <= w.x + w.w && y >= w.y && y <= w.y + 260.0).map(|w| w.label.clone())
}

/// 新視窗的位置：有指標位置就讓分頁頭落在滑鼠下，否則在原視窗右下偏 40
pub fn detach_position(pos: Option<(f64, f64)>, from: Option<(f64, f64)>) -> Option<(f64, f64)> {
    match pos.filter(|p| p.0.is_finite() && p.1.is_finite()) {
        Some((x, y)) => Some((x - 120.0, y - 18.0)),
        None => from.map(|(x, y)| (x + 40.0, y + 40.0)),
    }
}

/// 分頁拖出時帶給新視窗的內容
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InitialDoc {
    pub path: Option<String>,
    pub name: String,
    pub md: String,
    pub saved: String,
}

/// 清理輸入：名稱最多 260 字，`saved` 缺少時等於內容
pub fn sanitize_doc(path: Option<String>, name: Option<String>, md: Option<String>, saved: Option<String>) -> Option<InitialDoc> {
    let (name, md) = (name?, md?);
    Some(InitialDoc { path, name: name.chars().take(260).collect(), saved: saved.unwrap_or_else(|| md.clone()), md })
}

/// 命令列／第二個實例帶來的檔案：略過 `-` 開頭的參數與非文字檔，相對路徑以 cwd 為基準，且檔案必須存在
pub fn launch_files(args: &[String], cwd: &str) -> Vec<String> {
    args.iter()
        .filter(|a| !a.starts_with('-') && crate::fs::is_markdown_name(a))
        .map(|a| {
            let p = std::path::Path::new(a);
            if p.is_absolute() || cwd.is_empty() { p.to_path_buf() } else { std::path::Path::new(cwd).join(p) }
        })
        .filter(|p| p.exists())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

/// 圖譜視窗的網址片段：`graph=<encodeURIComponent(JSON)>`
pub fn graph_hash(folder: &str, current: Option<&str>) -> String {
    let cur = current.map(crate::json::quote).unwrap_or_else(|| "null".into());
    format!("graph={}", encode_component(&format!("{{\"folder\":{},\"current\":{}}}", crate::json::quote(folder), cur)))
}

/// 收件匣的全域快捷鍵：依序嘗試，第一個被其他程式（例如輸入法）占用時退而使用後面的
pub const INBOX_ACCELS: [&str; 3] = ["CommandOrControl+Alt+Space", "CommandOrControl+Shift+Alt+Space", "CommandOrControl+Alt+J"];

// ---------- 毛玻璃與顏色 ----------

/// 系統級毛玻璃支援：macOS vibrancy；Windows 11 22H2（build 22621）以上的 acrylic／mica；其餘不支援
pub fn material_support(os: &str, win_build: u32) -> &'static str {
    match os {
        "macos" => "vibrancy",
        "windows" if win_build >= 22621 => "win",
        _ => "none",
    }
}

/// 從 `cmd /c ver` 的輸出取出 Windows build 號（`Microsoft Windows [Version 10.0.22631.4602]` → 22631）
pub fn parse_win_build(ver: &str) -> Option<u32> {
    ver.split(|c: char| !(c.is_ascii_digit() || c == '.')).find_map(|tok| {
        let p: Vec<&str> = tok.split('.').collect();
        (p.len() >= 3 && p.iter().all(|x| !x.is_empty() && x.chars().all(|c| c.is_ascii_digit()))).then(|| p[2].parse().ok()).flatten()
    })
}

/// Electron `setBackgroundColor` 的十六進位寫法：#RGB、#ARGB、#RRGGBB、#AARRGGBB（注意 alpha 在前）。回傳 (r, g, b, a)
pub fn parse_hex_color(s: &str) -> Option<(u8, u8, u8, u8)> {
    let h = s.trim().strip_prefix('#')?;
    if !h.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let v = |i: usize, n: usize| u8::from_str_radix(&h[i..i + n], 16).ok();
    let d = |i: usize| u8::from_str_radix(&h[i..i + 1].repeat(2), 16).ok();
    match h.len() {
        3 => Some((d(0)?, d(1)?, d(2)?, 255)),
        4 => Some((d(1)?, d(2)?, d(3)?, d(0)?)),
        6 => Some((v(0, 2)?, v(2, 2)?, v(4, 2)?, 255)),
        8 => Some((v(2, 2)?, v(4, 2)?, v(6, 2)?, v(0, 2)?)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_whitelist() {
        for (u, ok) in [("https://a.com", true), ("HTTP://a.com", true), ("mailto:a@b.c", true), ("file:///etc/passwd", false), ("javascript:alert(1)", false), ("ftp://x", false), ("", false), ("httpsx://a", false)] {
            assert_eq!(open_external_ok(u), ok, "{u}");
        }
    }

    #[test]
    fn clean_close_with_other_windows_just_closes() {
        let mut g = Guard::default();
        assert_eq!(close_requested(&mut g, 2), CloseStep::Proceed);
        assert!(g.force && !g.closing);
        // 之後的關閉不再攔
        assert_eq!(close_requested(&mut g, 2), CloseStep::Proceed);
    }

    #[test]
    fn last_clean_window_asks_to_quit() {
        let mut g = Guard::default();
        assert_eq!(close_requested(&mut g, 1), CloseStep::AskQuit);
        assert_eq!(close_requested(&mut g, 1), CloseStep::Ignore, "詢問中再按關閉不會疊對話框");
        assert!(!answer_quit(&mut g, false));
        assert_eq!(g, Guard::default());
        assert_eq!(close_requested(&mut g, 1), CloseStep::AskQuit);
        assert!(answer_quit(&mut g, true));
        assert_eq!(close_requested(&mut g, 1), CloseStep::Proceed);
    }

    #[test]
    fn dirty_window_asks_to_save_even_with_siblings() {
        let mut g = Guard { dirty: true, ..Default::default() };
        assert_eq!(close_requested(&mut g, 3), CloseStep::AskSave);
        assert_eq!(answer_save(&mut g, SaveAnswer::Cancel), SaveAction::Nothing);
        assert!(!g.force && !g.closing);
        assert_eq!(close_requested(&mut g, 3), CloseStep::AskSave);
        assert_eq!(answer_save(&mut g, SaveAnswer::Save), SaveAction::SaveAllAndQuit);
        assert!(!g.force, "儲存完成後由畫面呼叫 forceClose");
        g.closing = true;
        assert_eq!(answer_save(&mut g, SaveAnswer::Discard), SaveAction::CloseNow);
        assert!(g.force && !g.closing);
        assert_eq!(close_requested(&mut g, 3), CloseStep::Proceed);
    }

    #[test]
    fn confirm_text_limits() {
        let (m, d, ok, c) = confirm_texts(&"題".repeat(500), Some(&"說".repeat(2000)), None, Some(""));
        assert_eq!((m.chars().count(), d.unwrap().chars().count(), ok.as_str(), c.as_str()), (400, 1600, "確定", "取消"));
        let (_, d, ok, c) = confirm_texts("m", Some(""), Some("刪除"), Some("保留"));
        assert_eq!((d, ok.as_str(), c.as_str()), (None, "刪除", "保留"));
    }

    #[test]
    fn sticky_geometry() {
        assert_eq!(sticky_bounds(100, 50, 1180, 1.0), (860, 50, 400, 560));
        assert_eq!(sticky_bounds(0, 0, 300, 1.0), (0, 0, 400, 560), "視窗比 420 窄時不往左移");
        assert_eq!(sticky_bounds(10, 20, 2360, 2.0), (10 + 2360 - 840, 20, 800, 1120));
    }

    #[test]
    fn labels_and_uri_components() {
        for (l, ok) in [("main", true), ("w2", true), ("w", false), ("w2x", false), ("graph1", false), ("inbox", false)] {
            assert_eq!(is_editor_label(l), ok, "{l}");
        }
        assert_eq!(encode_component("C:\\筆記 a&b/c.png"), "C%3A%5C%E7%AD%86%E8%A8%98%20a%26b%2Fc.png");
        assert_eq!(decode_component("C%3A%5C%E7%AD%86%E8%A8%98%20a").unwrap(), "C:\\筆記 a");
        assert_eq!(decode_component("%E7"), None);
        assert_eq!(decode_component("%zz"), None);
        assert_eq!(decode_component(&encode_component("a b!~*'()")).unwrap(), "a b!~*'()");
    }

    #[test]
    fn local_image_protocol_whitelist() {
        let (p, m) = local_image_request("/local/C%3A%5Cimg%5C%E5%9C%96.PNG").unwrap();
        assert_eq!((p.as_str(), m), ("C:\\img\\圖.PNG", "image/png"));
        assert_eq!(local_image_request("/local/%2Fa%2Fb.svg").unwrap().1, "image/svg+xml");
        assert_eq!(local_image_request("/local/%2Fa%2Fsecret.txt"), None);
        assert_eq!(local_image_request("/local/%2Fa%2Fx.ico"), None);
        assert_eq!(local_image_request("/local/%E7"), None);
        assert_eq!(local_image_request("nothing"), None);
    }

    #[test]
    fn one_file_one_window() {
        let mut o = OpenPaths::new(true);
        o.report("main", &["C:\\N\\A.md".into(), "x".repeat(2000)]);
        o.report("w2", &["c:/n/b.md".into()]);
        let alive = |_: &str| true;
        assert_eq!(o.other_window_with("w2", "c:\\n\\a.MD", &alive).as_deref(), Some("main"));
        assert_eq!(o.other_window_with("main", "C:/N/A.md", &alive), None, "自己開著不算");
        assert_eq!(o.other_window_with("w3", "C:/n/b.md", &alive).as_deref(), Some("w2"));
        assert_eq!(o.other_window_with("w3", "", &alive), None);
        assert_eq!(o.other_window_with("w3", "C:/n/b.md", &|l: &str| l != "w2"), None, "已關閉的視窗略過");
        o.forget("w2");
        assert_eq!(o.other_window_with("w3", "C:/n/b.md", &alive), None);
        let mut u = OpenPaths::new(false);
        u.report("main", &["/n/A.md".into()]);
        assert_eq!(u.other_window_with("w2", "/n/a.md", &alive), None, "Unix 分大小寫");
    }

    #[test]
    fn drop_targets_and_positions() {
        let r = |l: &str, x: f64, vis: bool, min: bool| WinRect { label: l.into(), x, y: 0.0, w: 800.0, h: 600.0, visible: vis, minimized: min };
        let wins = vec![r("main", 0.0, true, false), r("w2", 900.0, true, false), r("w3", 900.0, false, false), r("w4", 900.0, true, true)];
        assert_eq!(find_drop_target(&wins, "w9", 950.0, 100.0).as_deref(), Some("w2"));
        assert_eq!(find_drop_target(&wins, "w2", 950.0, 100.0), None, "不能放回自己");
        assert_eq!(find_drop_target(&wins, "w9", 950.0, 261.0), None, "超出分頁列範圍");
        assert_eq!(find_drop_target(&wins, "w9", 5000.0, 10.0), None);
        assert_eq!(detach_position(Some((500.0, 300.0)), Some((10.0, 10.0))), Some((380.0, 282.0)));
        assert_eq!(detach_position(Some((f64::NAN, 1.0)), Some((10.0, 10.0))), Some((50.0, 50.0)));
        assert_eq!(detach_position(None, None), None);
    }

    #[test]
    fn docs_launch_files_and_graph_hash() {
        assert_eq!(sanitize_doc(None, Some("n".repeat(300)), Some("內容".into()), None).unwrap().name.chars().count(), 260);
        assert_eq!(sanitize_doc(Some("p".into()), Some("a".into()), Some("md".into()), None).unwrap().saved, "md");
        assert_eq!(sanitize_doc(None, None, Some("x".into()), None), None);
        let d = std::env::temp_dir().join(format!("fwlaunch-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(d.join("a.md"), "x").unwrap();
        std::fs::write(d.join("b.png"), "x").unwrap();
        let args: Vec<String> = ["app.exe", "--flag.md", "a.md", "b.png", "missing.md"].iter().map(|s| s.to_string()).collect();
        assert_eq!(launch_files(&args, d.to_str().unwrap()), vec![d.join("a.md").to_string_lossy().into_owned()]);
        assert_eq!(graph_hash("C:\\n", None), "graph=%7B%22folder%22%3A%22C%3A%5C%5Cn%22%2C%22current%22%3Anull%7D");
        assert!(graph_hash("/n", Some("/n/a.md")).contains("%22current%22%3A%22%2Fn%2Fa.md%22"));
    }

    #[test]
    fn material_and_colors() {
        assert_eq!(material_support("macos", 0), "vibrancy");
        assert_eq!(material_support("windows", 22621), "win");
        assert_eq!(material_support("windows", 19045), "none");
        assert_eq!(material_support("linux", 99999), "none");
        assert_eq!(parse_win_build("\r\nMicrosoft Windows [Version 10.0.22631.4602]\r\n"), Some(22631));
        assert_eq!(parse_win_build("Microsoft Windows [版本 10.0.19045.5011]"), Some(19045));
        assert_eq!(parse_win_build("nothing"), None);
        assert_eq!(parse_hex_color("#fbfaf7"), Some((0xfb, 0xfa, 0xf7, 255)));
        assert_eq!(parse_hex_color("#00000000"), Some((0, 0, 0, 0)));
        assert_eq!(parse_hex_color("#80ff0000"), Some((255, 0, 0, 0x80)), "八位數是 AARRGGBB");
        assert_eq!(parse_hex_color("#fff"), Some((255, 255, 255, 255)));
        assert_eq!(parse_hex_color("#8f00"), Some((255, 0, 0, 0x88)));
        assert_eq!(parse_hex_color("red"), None);
        assert_eq!(parse_hex_color("#12345"), None);
        assert_eq!(parse_hex_color("#gggggg"), None);
    }
}
