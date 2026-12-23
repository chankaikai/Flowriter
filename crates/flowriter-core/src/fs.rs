//! 檔案系統：對應 Electron 主程序的 file:* / dir:* / path:* / folder:* / image:save / file:dataUrl。

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use crate::base64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileResult {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileListItem {
    pub name: String,
    pub path: String,
    pub rel: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchHit {
    pub path: String,
    pub name: String,
    pub line: usize,
    pub text: String,
}

/// 與 TS 的 `MD_RE` 相同：/\.(md|markdown|mdown|mkd|txt)$/i
pub fn is_markdown_name(name: &str) -> bool {
    match name.rsplit_once('.') {
        Some((_, ext)) => matches!(ext.to_ascii_lowercase().as_str(), "md" | "markdown" | "mdown" | "mkd" | "txt"),
        None => false,
    }
}

fn skip_name(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules"
}

pub fn strip_bom(s: &str) -> &str {
    s.strip_prefix('\u{feff}').unwrap_or(s)
}

fn s(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// `file:read`：讀不到（或不是 UTF-8）回傳 None
pub fn read_file(p: &str) -> Option<FileResult> {
    let text = fs::read_to_string(p).ok()?;
    Some(FileResult { path: p.to_string(), content: strip_bom(&text).to_string() })
}

/// `file:save`
pub fn save_file(p: &str, content: &str) -> bool {
    fs::write(p, content).is_ok()
}

/// `file:stat`：修改時間（毫秒）。不存在回傳 None
pub fn stat_mtime_ms(p: &str) -> Option<f64> {
    let m = fs::metadata(p).ok()?.modified().ok()?;
    let d = m.duration_since(UNIX_EPOCH).ok()?;
    Some(d.as_secs_f64() * 1000.0)
}

/// `dir:read`：略過隱藏檔與 node_modules；資料夾在前，其餘 Markdown／文字檔，依名稱排序
pub fn read_dir(p: &str) -> Vec<DirEntry> {
    let mut list = Vec::new();
    let Ok(rd) = fs::read_dir(p) else { return list };
    for e in rd.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if skip_name(&name) {
            continue;
        }
        let Ok(ft) = e.file_type() else { continue };
        let path = s(&e.path());
        if ft.is_dir() {
            // 資料夾式文件的 resource 資料夾（圖片、標注、資料）不在檔案樹裡顯示
            if name == "resource" && has_markdown(Path::new(p)) {
                continue;
            }
            list.push(DirEntry { name, path, is_dir: true });
        } else if is_markdown_name(&name) {
            list.push(DirEntry { name, path, is_dir: false });
        }
    }
    list.sort_by(|a, b| match (a.is_dir, b.is_dir) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(|| a.name.cmp(&b.name)),
    });
    list
}

fn has_markdown(dir: &Path) -> bool {
    fs::read_dir(dir).map(|rd| rd.flatten().any(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false) && is_markdown_name(&e.file_name().to_string_lossy()))).unwrap_or(false)
}

/// 檔名清理：去頭尾空白，`\ / : * ? " < > |` 換成 `-`
pub fn safe_name(n: &str) -> String {
    n.trim().chars().map(|c| if "\\/:*?\"<>|".contains(c) { '-' } else { c }).collect()
}

fn has_ext(n: &str) -> bool {
    Path::new(n).extension().is_some()
}

/// `file:create`：沒有副檔名就補 .md；已存在回傳 None（不覆蓋）
pub fn create_file(dir: &str, name: &str) -> Option<String> {
    let mut n = safe_name(name);
    if n.is_empty() {
        return None;
    }
    if !has_ext(&n) {
        n.push_str(".md");
    }
    let p = Path::new(dir).join(n);
    let mut f = fs::OpenOptions::new().write(true).create_new(true).open(&p).ok()?;
    f.write_all(b"").ok()?;
    Some(s(&p))
}

/// 建立「資料夾式文件」：`<dir>/<名稱>/<名稱>.md` 加一個空的 `resource` 資料夾；回傳 .md 路徑，同名資料夾已存在回傳 None
pub fn create_bundle(dir: &str, name: &str) -> Option<String> {
    let mut stem = safe_name(name);
    for ext in [".md", ".markdown"] {
        if stem.to_lowercase().ends_with(ext) {
            stem.truncate(stem.len() - ext.len());
        }
    }
    let stem = stem.trim().trim_end_matches('.').to_string();
    if stem.is_empty() {
        return None;
    }
    let folder = Path::new(dir).join(&stem);
    if folder.exists() {
        return None;
    }
    fs::create_dir_all(folder.join("resource")).ok()?;
    let md = folder.join(format!("{stem}.md"));
    fs::write(&md, b"").ok()?;
    Some(s(&md))
}

/// 建立資料夾；已存在回傳 None
pub fn create_folder(dir: &str, name: &str) -> Option<String> {
    let n = safe_name(name);
    let n = n.trim().trim_end_matches('.');
    if n.is_empty() {
        return None;
    }
    let p = Path::new(dir).join(n);
    if p.exists() {
        return None;
    }
    fs::create_dir_all(&p).ok()?;
    Some(s(&p))
}

/// `path:rename`：同資料夾改名；目標已存在回傳 None
pub fn rename_path(p: &str, new_name: &str) -> Option<String> {
    let n = safe_name(new_name);
    if n.is_empty() {
        return None;
    }
    let src = Path::new(p);
    let target = src.parent().unwrap_or_else(|| Path::new("")).join(&n);
    if target == src {
        return Some(p.to_string());
    }
    if target.exists() {
        return None;
    }
    fs::rename(src, &target).ok()?;
    Some(s(&target))
}

/// 供 ask 等模組沿用同一套檔案過濾規則
pub fn walk_markdown(dir: &Path, out: &mut Vec<PathBuf>, limit: usize) {
    walk(dir, out, limit)
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>, limit: usize) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut ents: Vec<_> = rd.flatten().collect();
    ents.sort_by_key(|e| e.file_name());
    for e in ents {
        if out.len() >= limit {
            return;
        }
        let name = e.file_name().to_string_lossy().into_owned();
        if skip_name(&name) {
            continue;
        }
        let Ok(ft) = e.file_type() else { continue };
        let p = e.path();
        if ft.is_dir() {
            walk(&p, out, limit);
        } else if is_markdown_name(&name) {
            out.push(p);
        }
    }
}

/// `folder:listAll`：遞迴列出所有 Markdown（上限 5000），`rel` 用正斜線
pub fn list_all(root: &str) -> Vec<FileListItem> {
    let mut files = Vec::new();
    walk(Path::new(root), &mut files, 5000);
    files
        .into_iter()
        .map(|p| {
            let rel = p.strip_prefix(root).unwrap_or(&p).components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/");
            FileListItem { name: p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(), path: s(&p), rel }
        })
        .collect()
}

/// `folder:search`：不分大小寫的逐行搜尋（最多掃 3000 個檔、回 300 筆，每行截 200 字）
pub fn search_folder(root: &str, query: &str) -> Vec<SearchHit> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }
    let mut files = Vec::new();
    walk(Path::new(root), &mut files, 3000);
    let mut hits = Vec::new();
    'outer: for p in files {
        let Ok(text) = fs::read_to_string(&p) else { continue };
        let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        for (i, line) in text.lines().enumerate() {
            if line.to_lowercase().contains(&q) {
                hits.push(SearchHit { path: s(&p), name: name.clone(), line: i + 1, text: line.trim().chars().take(200).collect() });
                if hits.len() >= 300 {
                    break 'outer;
                }
            }
        }
    }
    hits
}

/// `image:save`：存進文件旁的 assets/，同名自動加 -1、-2…，回傳相對路徑 `assets/xxx.png`
pub fn save_image(doc_path: &str, file_name: &str, data: &[u8]) -> Option<String> {
    let base = Path::new(doc_path).parent().unwrap_or_else(|| Path::new(""));
    // 資料夾式文件：圖片放 resource/pic，整個資料夾傳給別人時圖片會跟著走
    let (rel, dir) = if base.join("resource").is_dir() { ("resource/pic", base.join("resource").join("pic")) } else { ("assets", base.join("assets")) };
    fs::create_dir_all(&dir).ok()?;
    let fname = Path::new(file_name);
    let ext = fname.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_else(|| ".png".into());
    let stem_raw = fname.file_stem().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default();
    let mut stem: String = stem_raw.split(|c: char| "\\/:*?\"<>|".contains(c) || c.is_whitespace()).filter(|x| !x.is_empty()).collect::<Vec<_>>().join("-");
    if stem.is_empty() {
        stem = "image".into();
    }
    let mut name = format!("{stem}{ext}");
    let mut i = 1;
    while dir.join(&name).exists() {
        name = format!("{stem}-{i}{ext}");
        i += 1;
    }
    fs::write(dir.join(&name), data).ok()?;
    Some(format!("{rel}/{name}"))
}

/// 副檔名 → MIME（只認圖片）
pub fn image_mime(p: &str) -> Option<&'static str> {
    let ext = Path::new(p).extension()?.to_string_lossy().to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        _ => return None,
    })
}

/// `file:dataUrl`
pub fn data_url(p: &str) -> Option<String> {
    let mime = image_mime(p)?;
    let buf = fs::read(p).ok()?;
    Some(format!("data:{mime};base64,{}", base64::encode(&buf)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("fwcore-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn markdown_names() {
        for n in ["a.md", "A.MD", "x.markdown", "y.mdown", "z.mkd", "n.txt"] {
            assert!(is_markdown_name(n), "{n}");
        }
        for n in ["a.png", "md", "a.mdx", "noext"] {
            assert!(!is_markdown_name(n), "{n}");
        }
    }

    #[test]
    fn read_strips_bom_and_missing_is_none() {
        let d = tmp("read");
        let p = d.join("a.md");
        fs::write(&p, "\u{feff}# 標題").unwrap();
        assert_eq!(read_file(p.to_str().unwrap()).unwrap().content, "# 標題");
        assert!(read_file(d.join("nope.md").to_str().unwrap()).is_none());
        assert!(stat_mtime_ms(p.to_str().unwrap()).unwrap() > 1.0e12);
        assert!(stat_mtime_ms(d.join("nope").to_str().unwrap()).is_none());
    }

    #[test]
    fn create_rename_and_conflicts() {
        let d = tmp("create");
        let dir = d.to_str().unwrap();
        let p = create_file(dir, "  筆記:一?  ").unwrap();
        assert!(p.ends_with("筆記-一-.md"), "{p}");
        assert!(create_file(dir, "筆記:一?").is_none(), "已存在不可覆蓋");
        assert!(create_file(dir, "   ").is_none());
        let q = create_file(dir, "b.txt").unwrap();
        assert_eq!(rename_path(&p, "新名字").unwrap(), d.join("新名字").to_str().unwrap());
        assert!(rename_path(&q, "新名字").is_none(), "目標已存在");
        assert_eq!(rename_path(&q, "b.txt").unwrap(), q);
    }

    #[test]
    fn read_dir_filters_and_sorts() {
        let d = tmp("dir");
        fs::create_dir(d.join("zeta")).unwrap();
        fs::create_dir(d.join("Alpha")).unwrap();
        fs::create_dir(d.join(".git")).unwrap();
        fs::create_dir(d.join("node_modules")).unwrap();
        for f in ["b.md", "a.MD", "c.png", ".hidden.md"] {
            fs::write(d.join(f), "x").unwrap();
        }
        let names: Vec<_> = read_dir(d.to_str().unwrap()).into_iter().map(|e| (e.name, e.is_dir)).collect();
        assert_eq!(names, vec![("Alpha".into(), true), ("zeta".into(), true), ("a.MD".into(), false), ("b.md".into(), false)]);
        assert!(read_dir(d.join("nope").to_str().unwrap()).is_empty());
    }

    #[test]
    fn list_all_and_search() {
        let d = tmp("search");
        fs::create_dir_all(d.join("sub/deeper")).unwrap();
        fs::create_dir_all(d.join("node_modules/x")).unwrap();
        fs::write(d.join("a.md"), "第一行\nHello World\n").unwrap();
        fs::write(d.join("sub/b.md"), "  hello again  \n").unwrap();
        fs::write(d.join("sub/deeper/c.txt"), "none").unwrap();
        fs::write(d.join("node_modules/x/n.md"), "hello").unwrap();
        let root = d.to_str().unwrap();
        let mut rels: Vec<_> = list_all(root).into_iter().map(|i| i.rel).collect();
        rels.sort();
        assert_eq!(rels, vec!["a.md", "sub/b.md", "sub/deeper/c.txt"]);
        let hits = search_folder(root, "HELLO");
        assert_eq!(hits.len(), 2);
        assert_eq!((hits[0].line, hits[0].text.as_str()), (2, "Hello World"));
        assert_eq!(hits[1].text, "hello again");
        assert!(search_folder(root, "  ").is_empty());
    }

    #[test]
    fn bundle_and_resource() {
        let d = tmp("bundle");
        let md = create_bundle(d.to_str().unwrap(), "我的 筆記").unwrap();
        assert!(md.ends_with("我的 筆記.md") && Path::new(&md).is_file());
        assert!(d.join("我的 筆記/resource").is_dir());
        assert!(create_bundle(d.to_str().unwrap(), "我的 筆記.md").is_none(), "同名不覆蓋");
        assert_eq!(save_image(&md, "a b.png", b"1").unwrap(), "resource/pic/a-b.png");
        assert!(d.join("我的 筆記/resource/pic/a-b.png").is_file());
        // resource 資料夾不出現在檔案樹
        let names: Vec<String> = read_dir(d.join("我的 筆記").to_str().unwrap()).into_iter().map(|e| e.name).collect();
        assert_eq!(names, vec!["我的 筆記.md".to_string()]);
        // 一般資料夾沒有 resource 時維持 assets
        let plain = d.join("plain.md");
        fs::write(&plain, b"").unwrap();
        assert_eq!(save_image(plain.to_str().unwrap(), "x.png", b"1").unwrap(), "assets/x.png");
        assert!(create_folder(d.to_str().unwrap(), "子集").is_some());
        assert!(create_folder(d.to_str().unwrap(), "子集").is_none());
    }

    #[test]
    fn save_image_dedupes_names() {
        let d = tmp("img");
        let doc = d.join("doc.md");
        let doc = doc.to_str().unwrap();
        assert_eq!(save_image(doc, "my pic.png", b"1").unwrap(), "assets/my-pic.png");
        assert_eq!(save_image(doc, "my pic.png", b"2").unwrap(), "assets/my-pic-1.png");
        assert_eq!(save_image(doc, "noext", b"3").unwrap(), "assets/noext.png");
        assert_eq!(fs::read(d.join("assets/my-pic-1.png")).unwrap(), b"2");
    }

    #[test]
    fn data_url_only_images() {
        let d = tmp("dataurl");
        fs::write(d.join("a.png"), b"foo").unwrap();
        fs::write(d.join("a.md"), b"foo").unwrap();
        assert_eq!(data_url(d.join("a.png").to_str().unwrap()).unwrap(), "data:image/png;base64,Zm9v");
        assert!(data_url(d.join("a.md").to_str().unwrap()).is_none());
        assert!(data_url(d.join("missing.png").to_str().unwrap()).is_none());
    }
}
