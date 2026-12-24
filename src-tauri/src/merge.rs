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

/// 便條、鎖定、參考資料、語音便籤的 sidecar 都長這樣：`{"version":1,"files":{"<檔名>":[...]}}`，
/// 而且錨點都是「引文／段落文字」，不是字元位置。所以合併時只要把每份來源自己檔名底下的條目取出來，
/// 全部改掛到新文件的檔名底下，錨點就會跟著正文一起對上，不需要換算偏移。
/// （同一資料夾的檔案共用一份 sidecar，所以只取屬於這份來源的那一組，不會把鄰居的資料帶進來。）
pub fn entries_of(raw: &str, file_name: &str) -> Vec<Value> {
    let Ok(v) = serde_json::from_str::<Value>(raw) else { return vec![] };
    v.get("files").and_then(|f| f.get(file_name)).and_then(|l| l.as_array()).cloned().unwrap_or_default()
}

/// 把一行 Markdown 還原成接近編輯器裡看到的純文字（去掉區塊記號與常見行內記號，空白合併）
fn plain_line(line: &str) -> String {
    let mut t = line.trim();
    loop {
        let before = t;
        for pre in ["> ", "- [ ] ", "- [x] ", "- [X] ", "- ", "* ", "+ "] {
            if let Some(r) = t.strip_prefix(pre) {
                t = r.trim_start();
            }
        }
        let hashes = t.chars().take_while(|c| *c == '#').count();
        if (1..=6).contains(&hashes) && t[hashes..].starts_with(' ') {
            t = t[hashes..].trim_start();
        }
        let digits = t.chars().take_while(|c| c.is_ascii_digit()).count();
        if digits > 0 && t[digits..].starts_with(". ") {
            t = t[digits + 2..].trim_start();
        }
        if t == before {
            break;
        }
    }
    let mut out = String::new();
    let mut rest = t;
    while let Some(c) = rest.chars().next() {
        if rest.starts_with("](") {
            // 連結網址不是文字：跳到 ")"
            match rest.find(')') {
                Some(e) => rest = &rest[e + 1..],
                None => rest = "",
            }
            continue;
        }
        rest = &rest[c.len_utf8()..];
        if matches!(c, '*' | '`' | '[' | '~' | '\\') {
            continue;
        }
        out.push(c);
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn clean(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `quote` 在 `text`（Markdown）裡出現幾次。`starts` 為 true 時只算「以引文開頭的行」（語音便籤錨定段落開頭），
/// 否則算行內所有出現處（便條錨定選取的文字）。
pub fn count_quote(text: &str, quote: &str, starts: bool) -> usize {
    let q = clean(quote);
    if q.is_empty() {
        return 0;
    }
    let q80: String = q.chars().take(80).collect();
    text.lines()
        .map(plain_line)
        .map(|l| if starts { usize::from(l.starts_with(&q80)) } else { l.matches(q80.as_str()).count() })
        .sum()
}

/// 合併時，把條目的「第幾次出現」往後推：前面已併入的正文裡有幾處同樣的引文，就加上幾。
/// 這樣不同來源文件裡完全相同的引文，在合併後仍會掛回各自原本的位置。
pub fn shift_occ(items: &mut [Value], prior: &str, starts: bool) {
    if prior.trim().is_empty() {
        return;
    }
    for it in items.iter_mut() {
        let Some(q) = it.get("quote").and_then(|q| q.as_str()).map(String::from) else { continue };
        let add = count_quote(prior, &q, starts) as u64;
        if add == 0 {
            continue;
        }
        let old = it.get("occ").and_then(|o| o.as_u64()).unwrap_or(0);
        if let Some(m) = it.as_object_mut() {
            m.insert("occ".into(), Value::from(old + add));
        }
    }
}

/// 條目去重：物件用 `id` 判斷（語音音檔以 id 命名，不能重複），字串（鎖定段落）用內容判斷
pub fn push_unique(acc: &mut Vec<Value>, items: Vec<Value>) {
    for it in items {
        let dup = match it.get("id").and_then(|i| i.as_str()) {
            Some(id) => acc.iter().any(|x| x.get("id").and_then(|i| i.as_str()) == Some(id)),
            None => acc.contains(&it),
        };
        if !dup {
            acc.push(it);
        }
    }
}

/// 組成新文件的 sidecar JSON
pub fn sidecar_for(file_name: &str, entries: Vec<Value>) -> String {
    let mut files = serde_json::Map::new();
    files.insert(file_name.to_string(), Value::Array(entries));
    serde_json::json!({ "version": 1, "files": Value::Object(files) }).to_string()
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
    fn sidecar_entries_are_rekeyed_to_the_merged_file() {
        let a = r#"{"version":1,"files":{"a.md":[{"id":"n1","quote":"甲"}],"other.md":[{"id":"x","quote":"別人的"}]}}"#;
        let b = r#"{"version":1,"files":{"b.md":[{"id":"n2","quote":"乙"},{"id":"n1","quote":"重複"}]}}"#;
        let mut acc = vec![];
        push_unique(&mut acc, entries_of(a, "a.md"));
        push_unique(&mut acc, entries_of(b, "b.md"));
        assert_eq!(acc.len(), 2, "鄰居的資料不帶進來，重複 id 去掉");
        let out: Value = serde_json::from_str(&sidecar_for("合併.md", acc)).unwrap();
        assert_eq!(out["files"]["合併.md"][1]["quote"], "乙");
        assert!(out["files"].get("a.md").is_none());
        let mut locks = vec![];
        push_unique(&mut locks, vec![json!("段落一")]);
        push_unique(&mut locks, vec![json!("段落一"), json!("段落二")]);
        assert_eq!(locks.len(), 2);
    }

    #[test]
    fn duplicate_quotes_get_shifted_occurrence() {
        let a = "# 甲\n\n重複的句子在這裡。\n\n**重複的句子** 又一次\n";
        assert_eq!(count_quote(a, "重複的句子", false), 2);
        assert_eq!(count_quote(a, "重複的句子", true), 2);
        assert_eq!(count_quote("- 項目 [連結](http://x/重複)\n1. 項目", "項目", true), 2);
        let mut items = vec![json!({"id":"n","quote":"重複的句子"}), json!({"id":"m","quote":"獨有","occ":1})];
        shift_occ(&mut items, a, false);
        assert_eq!(items[0]["occ"], 2);
        assert!(items[1].get("occ").map(|o| o == 1).unwrap_or(false), "沒出現過就不動");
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
