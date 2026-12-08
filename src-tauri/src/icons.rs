//! 自訂圖示：視窗／工作列圖示（執行階段換）與 .md 檔案圖示（寫入目前使用者的檔案關聯登錄）。
//! 桌面捷徑與 exe 本身的圖示是 Windows 在安裝時嵌進檔案的，執行中的程式改不了。

/// 把單張 PNG 包成 .ico（Vista 以後的 ICO 容許直接放 PNG）。
pub fn png_to_ico(png: &[u8]) -> Option<Vec<u8>> {
    // PNG 檔頭 8 位元組 + IHDR：寬高在偏移 16..24
    if png.len() < 24 || &png[0..8] != b"\x89PNG\r\n\x1a\n" {
        return None;
    }
    let w = u32::from_be_bytes([png[16], png[17], png[18], png[19]]);
    let h = u32::from_be_bytes([png[20], png[21], png[22], png[23]]);
    if w == 0 || h == 0 || w > 256 || h > 256 {
        return None;
    }
    let mut out = Vec::with_capacity(22 + png.len());
    out.extend_from_slice(&[0, 0, 1, 0, 1, 0]); // reserved, type=1, count=1
    out.push(if w == 256 { 0 } else { w as u8 });
    out.push(if h == 256 { 0 } else { h as u8 });
    out.extend_from_slice(&[0, 0, 1, 0, 32, 0]); // colors, reserved, planes=1, bpp=32
    out.extend_from_slice(&(png.len() as u32).to_le_bytes());
    out.extend_from_slice(&22u32.to_le_bytes());
    out.extend_from_slice(png);
    Some(out)
}

/// 從 `reg query ... /ve` 的輸出取出預設值（REG_SZ 那一行）
pub fn parse_reg_default(out: &str) -> Option<String> {
    for line in out.lines() {
        if let Some(i) = line.find("REG_SZ") {
            let v = line[i + 6..].trim();
            if !v.is_empty() {
                return Some(v.to_string());
            }
        }
    }
    None
}

#[cfg(windows)]
fn reg(args: &[&str]) -> Option<String> {
    use std::os::windows::process::CommandExt;
    let o = std::process::Command::new("reg").args(args).creation_flags(0x0800_0000).output().ok()?;
    o.status.success().then(|| String::from_utf8_lossy(&o.stdout).into_owned())
}

/// 把 .md 系列副檔名（及它們現在對應的 ProgId）的圖示指向 ico_path
#[cfg(windows)]
pub fn apply_file_icon(ico_path: &std::path::Path) -> Result<(), String> {
    let icon = ico_path.to_string_lossy().to_string();
    let mut ok = false;
    let mut progids: Vec<String> = Vec::new();
    for ext in [".md", ".markdown", ".mdown", ".mkd"] {
        for hive in ["HKCU", "HKLM"] {
            let key = format!("{hive}\\Software\\Classes\\{ext}");
            if let Some(p) = reg(&["query", &key, "/ve"]).and_then(|o| parse_reg_default(&o)) {
                if !progids.contains(&p) {
                    progids.push(p);
                }
                break;
            }
        }
        let k = format!("HKCU\\Software\\Classes\\{ext}\\DefaultIcon");
        ok |= reg(&["add", &k, "/ve", "/d", &icon, "/f"]).is_some();
    }
    for p in progids {
        let k = format!("HKCU\\Software\\Classes\\{p}\\DefaultIcon");
        ok |= reg(&["add", &k, "/ve", "/d", &icon, "/f"]).is_some();
    }
    if !ok {
        return Err("registry".into());
    }
    // 通知檔案總管重新讀圖示（失敗無妨，重新整理或重新開機後也會更新）
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("ie4uinit.exe").arg("-show").creation_flags(0x0800_0000).spawn();
    Ok(())
}

#[cfg(not(windows))]
pub fn apply_file_icon(_ico_path: &std::path::Path) -> Result<(), String> {
    Err("unsupported".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ico_wraps_png() {
        let mut png = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
        png.extend_from_slice(&256u32.to_be_bytes());
        png.extend_from_slice(&256u32.to_be_bytes());
        png.extend_from_slice(&[8, 6, 0, 0, 0]);
        let ico = png_to_ico(&png).unwrap();
        assert_eq!(&ico[0..6], &[0, 0, 1, 0, 1, 0]);
        assert_eq!(ico[6], 0);
        assert_eq!(u32::from_le_bytes([ico[18], ico[19], ico[20], ico[21]]), 22);
        assert_eq!(&ico[22..], &png[..]);
        assert!(png_to_ico(b"nope").is_none());
    }

    #[test]
    fn reads_reg_default() {
        let out = "\r\nHKEY_CURRENT_USER\\Software\\Classes\\.md\r\n    (預設)    REG_SZ    Flowriter.md\r\n";
        assert_eq!(parse_reg_default(out).as_deref(), Some("Flowriter.md"));
        assert!(parse_reg_default("").is_none());
    }
}
