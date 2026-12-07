//! 收件匣：把一則想法追加到 `文件/Flowriter/Inbox.md`。對應 `src/shared/inbox.ts` 與 `src/main/inbox.ts` 的 append。

use std::io::Write;
use std::path::Path;

pub const MAX_LEN: usize = 20_000;

/// 一行的格式：待辦勾選框 + 時間 + 內容；多行內容以縮排接續，維持是合法的 Markdown 清單
pub fn format_line(text: &str, y: i64, mo: u32, d: u32, h: u32, mi: u32) -> String {
    let unified = text.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines = unified.trim().split('\n');
    let first = lines.next().unwrap_or("");
    let mut out = format!("- [ ] {y:04}-{mo:02}-{d:02} {h:02}:{mi:02} {first}");
    for l in lines {
        out.push('\n');
        out.push_str(format!("  {l}").trim_end());
    }
    out.push('\n');
    out
}

/// 追加一行（目錄不存在會建立）。空白、過長的內容不收，回傳是否成功
pub fn append(path: &Path, text: &str, now: (i64, u32, u32, u32, u32)) -> bool {
    if text.trim().is_empty() || text.encode_utf16().count() > MAX_LEN {
        return false;
    }
    if let Some(dir) = path.parent() {
        if std::fs::create_dir_all(dir).is_err() {
            return false;
        }
    }
    let line = format_line(text, now.0, now.1, now.2, now.3, now.4);
    std::fs::OpenOptions::new().create(true).append(true).open(path).and_then(|mut f| f.write_all(line.as_bytes())).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_like_electron() {
        assert_eq!(format_line("buy milk", 2026, 11, 24, 4, 5), "- [ ] 2026-11-24 04:05 buy milk\n");
        assert_eq!(format_line("a\r\nb", 2026, 11, 24, 4, 5), "- [ ] 2026-11-24 04:05 a\n  b\n");
        assert_eq!(format_line("  x \n", 2026, 11, 24, 4, 5), "- [ ] 2026-11-24 04:05 x\n");
        assert_eq!(format_line("a\n\nb  ", 2026, 1, 2, 3, 4), "- [ ] 2026-01-02 03:04 a\n\n  b\n");
        assert_eq!(format_line("a\rb", 2026, 1, 2, 3, 4), "- [ ] 2026-01-02 03:04 a\n  b\n");
    }

    #[test]
    fn appends_and_rejects() {
        let d = std::env::temp_dir().join(format!("fwinbox-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let f = d.join("Flowriter/Inbox.md");
        let now = (2026, 11, 24, 4, 5);
        assert!(append(&f, "第一則", now));
        assert!(append(&f, "第二則\n續行", now));
        assert!(!append(&f, "   \n", now));
        assert!(!append(&f, &"字".repeat(MAX_LEN + 1), now));
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "- [ ] 2026-11-24 04:05 第一則\n- [ ] 2026-11-24 04:05 第二則\n  續行\n");
    }
}
