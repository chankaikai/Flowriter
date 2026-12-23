//! 檔案樹的搬移／複製／刪除／重新命名。
//!
//! 「資料夾式文件」＝ `<名稱>/<名稱>.md` 加一個 `resource` 資料夾。對這種文件操作時，整個資料夾一起動，
//! 圖片、標注、資料就不會和文件分家。一般 .md 則連同它引用的 `assets/` 圖片一起搬／複製。

use std::fs;
use std::path::{Path, PathBuf};

use crate::fs::is_markdown_name;

fn s(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

/// 這個 .md 是資料夾式文件時，回傳它所在的資料夾（資料夾名＝檔名主體，且裡面有 `resource`）
pub fn bundle_root(md: &str) -> Option<PathBuf> {
    let p = Path::new(md);
    let name = p.file_name()?.to_string_lossy().into_owned();
    if !is_markdown_name(&name) {
        return None;
    }
    let dir = p.parent()?;
    if !dir.join("resource").is_dir() {
        return None;
    }
    let stem = p.file_stem()?.to_string_lossy().into_owned();
    (dir.file_name()?.to_string_lossy() == stem.as_str()).then(|| dir.to_path_buf())
}

/// 文件裡以相對路徑引用、且確實存在於 `assets/` 的圖片檔（一般 .md 搬家時要帶走的附帶檔案）
pub fn referenced_assets(md: &str) -> Vec<PathBuf> {
    let dir = Path::new(md).parent().unwrap_or_else(|| Path::new(""));
    let Ok(text) = fs::read_to_string(md) else { return vec![] };
    let mut out: Vec<PathBuf> = vec![];
    let mut rest = text.as_str();
    while let Some(i) = rest.find("](") {
        rest = &rest[i + 2..];
        let end = rest.find([')', ' ', '\n']).unwrap_or(rest.len());
        let link = rest[..end].trim().trim_matches(['<', '>']);
        if let Some(name) = link.strip_prefix("assets/") {
            if !name.is_empty() && !name.contains("..") {
                let f = dir.join("assets").join(name);
                if f.is_file() && !out.contains(&f) {
                    out.push(f);
                }
            }
        }
    }
    out
}

fn unique_in(dir: &Path, name: &str, is_dir: bool) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 && !is_dir => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    for n in 2..1000 {
        let c = dir.join(format!("{stem} ({n}){ext}"));
        if !c.exists() {
            return c;
        }
    }
    first
}

/// `<dir>/<name>.<ext>`；已存在就加編號，不覆蓋
pub fn unique_file(dir: &str, name: &str, ext: &str) -> PathBuf {
    let n = crate::fs::safe_name(name);
    unique_in(Path::new(dir), &format!("{n}.{ext}"), false)
}

fn copy_dir(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for e in fs::read_dir(src)?.flatten() {
        let to = dst.join(e.file_name());
        if e.file_type()?.is_dir() {
            copy_dir(&e.path(), &to)?;
        } else {
            fs::copy(e.path(), &to)?;
        }
    }
    Ok(())
}

fn is_inside(child: &Path, parent: &Path) -> bool {
    child == parent || child.starts_with(parent)
}

/// 搬到 `dest_dir` 底下；回傳新路徑（資料夾式文件回傳 .md 的新路徑）。同名已存在、搬進自己裡面都回傳 None
pub fn move_into(src: &str, dest_dir: &str) -> Option<String> {
    let src_p = Path::new(src);
    let dest = Path::new(dest_dir);
    if !dest.is_dir() || !src_p.exists() {
        return None;
    }
    // 資料夾式文件：搬整個資料夾
    if let Some(root) = bundle_root(src) {
        let name = root.file_name()?.to_os_string();
        let md_name = src_p.file_name()?.to_os_string();
        let to = move_dir(&root, dest, &name)?;
        return Some(s(&to.join(md_name)));
    }
    if src_p.is_dir() {
        let name = src_p.file_name()?.to_os_string();
        return move_dir(src_p, dest, &name).map(|p| s(&p));
    }
    let name = src_p.file_name()?.to_os_string();
    let to = dest.join(&name);
    if to == src_p {
        return Some(src.to_string());
    }
    if to.exists() {
        return None;
    }
    let assets = referenced_assets(src);
    move_file(src_p, &to)?;
    if !assets.is_empty() {
        let adir = dest.join("assets");
        let _ = fs::create_dir_all(&adir);
        for a in assets {
            if let Some(n) = a.file_name() {
                let t = adir.join(n);
                if !t.exists() {
                    let _ = move_file(&a, &t);
                }
            }
        }
    }
    Some(s(&to))
}

fn move_file(from: &Path, to: &Path) -> Option<()> {
    if fs::rename(from, to).is_ok() {
        return Some(());
    }
    fs::copy(from, to).ok()?;
    fs::remove_file(from).ok()
}

fn move_dir(from: &Path, dest: &Path, name: &std::ffi::OsStr) -> Option<PathBuf> {
    let to = dest.join(name);
    if is_inside(dest, from) {
        return None; // 不能搬進自己（或自己的子資料夾）裡
    }
    if to == from {
        return Some(to);
    }
    if to.exists() {
        return None;
    }
    if fs::rename(from, &to).is_ok() {
        return Some(to);
    }
    copy_dir(from, &to).ok()?;
    fs::remove_dir_all(from).ok()?;
    Some(to)
}

/// 複製到 `dest_dir`；同名就自動加編號。回傳新路徑
pub fn copy_into(src: &str, dest_dir: &str) -> Option<String> {
    let src_p = Path::new(src);
    let dest = Path::new(dest_dir);
    if !dest.is_dir() || !src_p.exists() {
        return None;
    }
    if let Some(root) = bundle_root(src) {
        let name = root.file_name()?.to_string_lossy().into_owned();
        let to = unique_in(dest, &name, true);
        if is_inside(dest, &root) {
            return None;
        }
        // 資料夾改名時，裡面的 md 也要跟著改名，否則就不再是資料夾式文件
        copy_dir(&root, &to).ok()?;
        let new_stem = to.file_name()?.to_string_lossy().into_owned();
        let old_md = to.join(src_p.file_name()?);
        let ext = src_p.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_else(|| "md".into());
        let new_md = to.join(format!("{new_stem}.{ext}"));
        if old_md != new_md {
            fs::rename(&old_md, &new_md).ok()?;
        }
        return Some(s(&new_md));
    }
    if src_p.is_dir() {
        if is_inside(dest, src_p) {
            return None;
        }
        let to = unique_in(dest, &src_p.file_name()?.to_string_lossy(), true);
        copy_dir(src_p, &to).ok()?;
        return Some(s(&to));
    }
    let to = unique_in(dest, &src_p.file_name()?.to_string_lossy(), false);
    fs::copy(src_p, &to).ok()?;
    let assets = referenced_assets(src);
    if !assets.is_empty() {
        let adir = dest.join("assets");
        let _ = fs::create_dir_all(&adir);
        for a in assets {
            if let Some(n) = a.file_name() {
                let t = adir.join(n);
                if !t.exists() {
                    let _ = fs::copy(&a, &t);
                }
            }
        }
    }
    Some(s(&to))
}

/// 永久刪除（不進回收桶）。資料夾式文件刪掉整個資料夾；資料夾連同裡面全部一起刪
pub fn remove_forever(p: &str) -> bool {
    let path = Path::new(p);
    if let Some(root) = bundle_root(p) {
        return fs::remove_dir_all(root).is_ok();
    }
    if path.is_dir() {
        return fs::remove_dir_all(path).is_ok();
    }
    fs::remove_file(path).is_ok()
}

/// 重新命名；資料夾式文件改名時，資料夾和 .md 一起改。回傳新的路徑
pub fn rename_smart(p: &str, new_name: &str) -> Option<String> {
    let Some(root) = bundle_root(p) else { return crate::fs::rename_path(p, new_name) };
    let mut stem = crate::fs::safe_name(new_name);
    for ext in [".md", ".markdown"] {
        if stem.to_lowercase().ends_with(ext) {
            stem.truncate(stem.len() - ext.len());
        }
    }
    let stem = stem.trim().trim_end_matches('.').to_string();
    if stem.is_empty() {
        return None;
    }
    let md = Path::new(p);
    let ext = md.extension()?.to_string_lossy().into_owned();
    let old_stem = md.file_stem()?.to_string_lossy().into_owned();
    if stem == old_stem {
        return Some(p.to_string());
    }
    let parent = root.parent()?;
    let new_root = parent.join(&stem);
    if new_root.exists() {
        return None;
    }
    let inner = root.join(format!("{stem}.{ext}"));
    fs::rename(md, &inner).ok()?;
    if fs::rename(&root, &new_root).is_err() {
        let _ = fs::rename(&inner, md); // 還原
        return None;
    }
    Some(s(&new_root.join(format!("{stem}.{ext}"))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fs::create_bundle;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("fwops-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn bundle_move_copy_remove_rename() {
        let d = tmp("all");
        let root = d.to_str().unwrap();
        let md = create_bundle(root, "筆記").unwrap();
        fs::write(&md, "![x](resource/pic/a.png)").unwrap();
        fs::create_dir_all(d.join("筆記/resource/pic")).unwrap();
        fs::write(d.join("筆記/resource/pic/a.png"), b"1").unwrap();
        let box_dir = d.join("盒子");
        fs::create_dir_all(&box_dir).unwrap();

        // 搬：整個資料夾（含 resource）一起走
        let moved = move_into(&md, box_dir.to_str().unwrap()).unwrap();
        assert!(moved.ends_with("盒子/筆記/筆記.md") || moved.ends_with("盒子\\筆記\\筆記.md"));
        assert!(box_dir.join("筆記/resource/pic/a.png").is_file());
        assert!(!d.join("筆記").exists());
        // 不能把資料夾搬進自己裡面
        assert!(move_into(box_dir.to_str().unwrap(), box_dir.join("筆記").to_str().unwrap()).is_none());

        // 複製：同名自動編號，且裡面的 md 跟著改名
        let copy = copy_into(&moved, box_dir.to_str().unwrap()).unwrap();
        assert!(Path::new(&copy).is_file());
        assert!(copy.contains("筆記 (2)"));
        assert!(bundle_root(&copy).is_some());

        // 改名：資料夾和 md 一起改
        let renamed = rename_smart(&moved, "新名字").unwrap();
        assert!(Path::new(&renamed).is_file() && renamed.contains("新名字"));
        assert!(bundle_root(&renamed).is_some());

        // 刪除：整個資料夾
        assert!(remove_forever(&renamed));
        assert!(!box_dir.join("新名字").exists());
        assert!(remove_forever(box_dir.to_str().unwrap()));
        assert!(!box_dir.exists());
    }

    #[test]
    fn plain_doc_takes_assets() {
        let d = tmp("plain");
        let a = d.join("a");
        let b = d.join("b");
        fs::create_dir_all(a.join("assets")).unwrap();
        fs::create_dir_all(&b).unwrap();
        fs::write(a.join("assets/p.png"), b"1").unwrap();
        fs::write(a.join("n.md"), "![](assets/p.png)\n![](assets/none.png)\n![](https://x/y.png)").unwrap();
        let to = move_into(a.join("n.md").to_str().unwrap(), b.to_str().unwrap()).unwrap();
        assert!(Path::new(&to).is_file());
        assert!(b.join("assets/p.png").is_file());
        assert!(!a.join("assets/p.png").exists());
    }
}
