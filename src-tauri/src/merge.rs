//! 合併多個 Markdown 文件：正文依序串接，圖片與資料（標注、引用、語音等）一起併進新文件的 resource 資料夾。

use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

/// 把正文裡指向本機 `resource/…` 或 `assets/…` 的相對圖片複製到 `pic_dir`，並把連結改成 `resource/pic/<檔名>`。
/// 檔名衝突時前面加上 `<序號>-`。
pub fn rewrite_links(content: &str, doc_dir: &Path, pic_dir: &Path, index: usize) -> String {
    let mut out = String::with_capacity(content.len());
    let mut rest = content;
    while let Some(i) = rest.find("](") {
        out.push_str(&rest[..i + 2]);
        rest = &rest[i + 2..];
        let end = rest.find([')', ' ', '\n']).unwrap_or(rest.len());
        let raw = &rest[..end];
        let link = raw.trim().trim_matches(['<', '>']);
        let decoded = link.replace("%20", " ");
        let mut replaced = None;
        if (decoded.starts_with("resource/") || decoded.starts_with("assets/")) && !decoded.contains("..") {
            let f = doc_dir.join(&decoded);
            if f.is_file() {
                if let Some(name) = f.file_name().map(|n| n.to_string_lossy().into_owned()) {
                    let _ = fs::create_dir_all(pic_dir);
                    let mut target = pic_dir.join(&name);
                    if target.exists() && fs::read(&target).ok() != fs::read(&f).ok() {
                        target = pic_dir.join(format!("{}-{name}", index + 1));
                    }
                    if !target.exists() {
                        let _ = fs::copy(&f, &target);
                    }
                    let final_name = target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or(name);
                    replaced = Some(format!("resource/pic/{}", final_name.replace(' ', "%20")));
                }
            }
        }
        match replaced {
            Some(r) => out.push_str(&r),
            None => out.push_str(raw),
        }
        rest = &rest[end..];
    }
    out.push_str(rest);
    out
}

/// 合併兩份 JSON 資料：陣列接在後面；物件逐 key 合併（同 key 兩邊都是陣列／物件就遞迴，否則保留先出現的）
pub fn merge_json(a: Value, b: Value) -> Value {
    match (a, b) {
        (Value::Array(mut x), Value::Array(y)) => {
            x.extend(y);
            Value::Array(x)
        }
        (Value::Object(mut x), Value::Object(y)) => {
            for (k, v) in y {
                match x.remove(&k) {
                    Some(old) => {
                        x.insert(k, merge_json(old, v));
                    }
                    None => {
                        x.insert(k, v);
                    }
                }
            }
            Value::Object(x)
        }
        (a, _) => a,
    }
}

/// 來源文件的語音音檔資料夾（資料夾式文件在 resource/audio，一般文件在 .inkwell/media）
pub fn audio_dirs(doc: &str) -> Vec<PathBuf> {
    let d = Path::new(doc).parent().unwrap_or_else(|| Path::new(""));
    vec![d.join("resource").join("audio"), d.join(".inkwell").join("media")]
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn json_merge() {
        assert_eq!(merge_json(json!([1]), json!([2])), json!([1, 2]));
        assert_eq!(merge_json(json!({"a":[1],"b":1}), json!({"a":[2],"b":2,"c":3})), json!({"a":[1,2],"b":1,"c":3}));
        assert_eq!(merge_json(json!(1), json!([2])), json!(1));
    }

    #[test]
    fn links_are_copied_and_rewritten() {
        let d = std::env::temp_dir().join(format!("fwmerge-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("a/assets")).unwrap();
        fs::create_dir_all(d.join("b/resource/pic")).unwrap();
        fs::write(d.join("a/assets/x.png"), b"A").unwrap();
        fs::write(d.join("b/resource/pic/x.png"), b"B").unwrap();
        let pic = d.join("out/resource/pic");
        let a = rewrite_links("![](assets/x.png) ![](https://h/x.png)", &d.join("a"), &pic, 0);
        let b = rewrite_links("![](resource/pic/x.png)", &d.join("b"), &pic, 1);
        assert_eq!(a, "![](resource/pic/x.png) ![](https://h/x.png)");
        assert_eq!(b, "![](resource/pic/2-x.png)");
        assert_eq!(fs::read(pic.join("x.png")).unwrap(), b"A");
        assert_eq!(fs::read(pic.join("2-x.png")).unwrap(), b"B");
    }
}
