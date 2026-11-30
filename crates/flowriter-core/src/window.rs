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
}
