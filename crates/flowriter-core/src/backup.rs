//! 使用者資料備份／還原／搬家。對應 `src/main/dataTools.ts` 的 data:backup／restore／moveDir，
//! `.flowbak` 格式與舊版完全相同：一個 JSON，`files[].b` 是檔案內容的 base64，舊備份直接還原得了。

use std::fs;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};

use crate::{base64, json, jsonv::Json};

pub const MAX_BYTES: u64 = 400 * 1024 * 1024;
pub const DIRS: [&str; 4] = ["history", "capsules", "ambient-user", "ambient"];
pub const FILES: [&str; 2] = ["drawer.enc", "sidecar.key"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupFile {
    pub rel: String,
    pub abs: PathBuf,
    pub size: u64,
}

fn walk(dir: &Path, base: &Path, out: &mut Vec<BackupFile>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut ents: Vec<_> = rd.flatten().collect();
    ents.sort_by_key(|e| e.file_name());
    for e in ents {
        let abs = e.path();
        let Ok(md) = fs::metadata(&abs) else { continue };
        if md.is_dir() {
            walk(&abs, base, out);
        } else {
            let rel = abs.strip_prefix(base).unwrap_or(&abs).components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/");
            out.push(BackupFile { rel, abs, size: md.len() });
        }
    }
}

/// 要備份的檔案清單（歷史版本、時間膠囊、環境音、抽屜、sidecar 金鑰）
pub fn collect(root: &Path) -> Vec<BackupFile> {
    let mut list = Vec::new();
    for d in DIRS {
        walk(&root.join(d), root, &mut list);
    }
    for f in FILES {
        let abs = root.join(f);
        if let Ok(md) = fs::metadata(&abs) {
            if md.is_file() {
                list.push(BackupFile { rel: f.to_string(), abs, size: md.len() });
            }
        }
    }
    list
}

pub struct BackupDone {
    pub count: usize,
    pub bytes: u64,
}

/// 寫出備份檔。`local` 是前端 localStorage 的內容（原樣存進去，還原時交還）。
pub fn write_backup(root: &Path, out_path: &str, local: &[(String, String)], created_at_ms: u64) -> Result<BackupDone, String> {
    let files = collect(root);
    let total: u64 = files.iter().map(|f| f.size).sum();
    if total > MAX_BYTES {
        return Err(format!("資料超過 {} MB，無法打包", MAX_BYTES / 1_048_576));
    }
    let io = |e: std::io::Error| e.to_string();
    let mut w = BufWriter::new(fs::File::create(out_path).map_err(io)?);
    let loc = local.iter().map(|(k, v)| format!("{}:{}", json::quote(k), json::quote(v))).collect::<Vec<_>>().join(",");
    write!(w, "{{\"app\":\"Flowriter\",\"format\":1,\"createdAt\":{created_at_ms},\"local\":{{{loc}}},\"files\":[").map_err(io)?;
    for (i, f) in files.iter().enumerate() {
        let data = fs::read(&f.abs).map_err(io)?;
        if i > 0 {
            w.write_all(b",").map_err(io)?;
        }
        write!(w, "{{\"p\":{},\"b\":\"{}\"}}", json::quote(&f.rel), base64::encode(&data)).map_err(io)?;
    }
    w.write_all(b"]}").map_err(io)?;
    w.flush().map_err(io)?;
    Ok(BackupDone { count: files.len(), bytes: total })
}

/// 備份檔裡的相對路徑只能落在資料夾內，且只接受我們自己會備份的位置（防路徑穿越）
pub fn safe_rel(p: &str) -> bool {
    if p.is_empty() || p.starts_with('/') || p.contains('\\') || p.contains(':') {
        return false;
    }
    if p.split('/').any(|c| c.is_empty() || c == "." || c == "..") {
        return false;
    }
    let top = p.split('/').next().unwrap_or("");
    (p.contains('/') && DIRS.contains(&top)) || FILES.contains(&p)
}

pub struct Restored {
    pub count: usize,
    pub local: Vec<(String, String)>,
}

pub fn restore_backup(root: &Path, bundle_path: &str) -> Result<Restored, String> {
    let text = fs::read_to_string(bundle_path).map_err(|e| e.to_string())?;
    let j = Json::parse(&text).ok_or("這不是 Flowriter 的備份檔")?;
    let files = j.get("files").filter(|f| matches!(f, Json::Arr(_)));
    if j.get("app").and_then(Json::as_str) != Some("Flowriter") || j.get("format").and_then(Json::as_f64) != Some(1.0) || files.is_none() {
        return Err("這不是 Flowriter 的備份檔".into());
    }
    let mut count = 0;
    for f in files.unwrap().as_arr() {
        let (Some(p), Some(b)) = (f.get("p").and_then(Json::as_str), f.get("b").and_then(Json::as_str)) else { continue };
        if !safe_rel(p) {
            continue;
        }
        let Some(data) = base64::decode(b) else { continue };
        let dest = root.join(p);
        if let Some(dir) = dest.parent() {
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        fs::write(&dest, data).map_err(|e| e.to_string())?;
        count += 1;
    }
    let local = match j.get("local") {
        Some(Json::Obj(kv)) => kv.iter().filter_map(|(k, v)| v.as_str().map(|s| (k.clone(), s.to_string()))).collect(),
        _ => Vec::new(),
    };
    Ok(Restored { count, local })
}

fn copy_no_overwrite(src: &Path, dst: &Path) -> std::io::Result<()> {
    if src.is_dir() {
        fs::create_dir_all(dst)?;
        for e in fs::read_dir(src)?.flatten() {
            copy_no_overwrite(&e.path(), &dst.join(e.file_name()))?;
        }
    } else if !dst.exists() {
        fs::copy(src, dst)?;
    }
    Ok(())
}

/// 搬家：把資料複製到 `<chosen>/Flowriter-data`（不覆蓋已存在的檔案、不刪舊資料）。回傳新位置。
pub fn move_data(from: &Path, chosen: &Path) -> Result<PathBuf, String> {
    let target = chosen.join("Flowriter-data");
    if target == from {
        return Err("已經是這個位置".into());
    }
    if target.starts_with(from) {
        return Err("新位置不能在目前資料夾裡面".into());
    }
    let io = |e: std::io::Error| e.to_string();
    fs::create_dir_all(&target).map_err(io)?;
    for n in ["history", "capsules", "ambient-user", "ambient", "music"] {
        let src = from.join(n);
        if src.exists() {
            copy_no_overwrite(&src, &target.join(n)).map_err(io)?;
        }
    }
    for f in ["drawer.enc", "sidecar.key", "music-config.json"] {
        let src = from.join(f);
        if src.exists() {
            copy_no_overwrite(&src, &target.join(f)).map_err(io)?;
        }
    }
    Ok(target)
}

/// 開機指標檔內容：重新啟動後才讀這個位置
pub fn boot_pointer(target: &Path) -> String {
    format!("{{\"dataDir\":{}}}", json::quote(&target.to_string_lossy()))
}

/// 自 1970-01-01 起的天數 → (年, 月, 日)（UTC，與 `toISOString().slice(0,10)` 一致）
pub fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719468;
    let era = z.div_euclid(146097);
    let doe = z.rem_euclid(146097);
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// 讀開機指標檔：回傳搬家後的資料夾（不存在或壞掉就回 None，用預設位置）
pub fn read_boot_pointer(text: &str) -> Option<String> {
    let j = Json::parse(text)?;
    let d = j.get("dataDir")?.as_str()?;
    (!d.is_empty()).then(|| d.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("fwbak-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn seed(root: &Path) {
        fs::create_dir_all(root.join("history/abc")).unwrap();
        fs::create_dir_all(root.join("capsules")).unwrap();
        fs::create_dir_all(root.join("ambient-user")).unwrap();
        fs::create_dir_all(root.join("elsewhere")).unwrap();
        fs::write(root.join("history/abc/1.md"), "快照 \"一\"\n").unwrap();
        fs::write(root.join("history/abc/name.txt"), "筆記.md").unwrap();
        fs::write(root.join("capsules/9.json"), "{}").unwrap();
        fs::write(root.join("ambient-user/雨聲.mp3"), [0u8, 255, 1, 2, 3]).unwrap();
        fs::write(root.join("drawer.enc"), "密文").unwrap();
        fs::write(root.join("sidecar.key"), "a2V5").unwrap();
        fs::write(root.join("elsewhere/x.txt"), "不備份").unwrap();
    }

    #[test]
    fn civil_dates() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(19782), (2024, 2, 29));
        assert_eq!(civil_from_days(20423), (2025, 12, 1));
        assert_eq!(civil_from_days(-1), (1969, 12, 31));
    }

    #[test]
    fn backup_and_restore_roundtrip() {
        let a = tmp("a");
        seed(&a);
        let out = tmp("out").join("b.flowbak");
        let local = vec![("flowriter.workspace.v1".to_string(), "{\"x\":\"含\\\"引號\"}".to_string())];
        let done = write_backup(&a, out.to_str().unwrap(), &local, 1700000000000).unwrap();
        assert_eq!(done.count, 6);
        let b = tmp("b");
        let r = restore_backup(&b, out.to_str().unwrap()).unwrap();
        assert_eq!(r.count, 6);
        assert_eq!(r.local, local);
        assert_eq!(fs::read_to_string(b.join("history/abc/1.md")).unwrap(), "快照 \"一\"\n");
        assert_eq!(fs::read(b.join("ambient-user/雨聲.mp3")).unwrap(), vec![0u8, 255, 1, 2, 3]);
        assert_eq!(fs::read_to_string(b.join("drawer.enc")).unwrap(), "密文");
        assert!(!b.join("elsewhere").exists());
    }

    #[test]
    fn restore_rejects_foreign_files_and_traversal() {
        let root = tmp("guard");
        for (p, ok) in [("history/a/1.md", true), ("drawer.enc", true), ("../evil", false), ("history/../../evil", false), ("/abs", false), ("history\\a", false), ("C:/x", false), ("elsewhere/x", false), ("history", false), ("history//a", false), ("capsules/./a", false)] {
            assert_eq!(safe_rel(p), ok, "{p}");
        }
        let bundle = root.join("evil.flowbak");
        fs::write(&bundle, r#"{"app":"Flowriter","format":1,"createdAt":1,"local":{"k":"v","n":5},"files":[{"p":"../escape","b":"eA=="},{"p":"history/ok/1.md","b":"aGk="},{"p":"history/bad","b":"***"},{"b":"eA=="}]}"#).unwrap();
        let r = restore_backup(&root.join("data"), bundle.to_str().unwrap()).unwrap();
        assert_eq!(r.count, 1);
        assert_eq!(r.local, vec![("k".to_string(), "v".to_string())]);
        assert!(!root.join("escape").exists());
        assert_eq!(fs::read_to_string(root.join("data/history/ok/1.md")).unwrap(), "hi");
        fs::write(&bundle, r#"{"app":"Other","format":1,"files":[]}"#).unwrap();
        assert_eq!(restore_backup(&root, bundle.to_str().unwrap()).err().unwrap(), "這不是 Flowriter 的備份檔");
        fs::write(&bundle, "garbage").unwrap();
        assert!(restore_backup(&root, bundle.to_str().unwrap()).is_err());
    }

    #[test]
    fn restores_a_backup_written_by_electron() {
        // JSON.stringify 產生的格式（含 createdAt、順序、base64）
        let d = tmp("legacy");
        let f = d.join("old.flowbak");
        fs::write(&f, r#"{"app":"Flowriter","format":1,"createdAt":1700000000000,"local":{},"files":[{"p":"capsules/1.json","b":"e30="}]}"#).unwrap();
        let r = restore_backup(&d.join("root"), f.to_str().unwrap()).unwrap();
        assert_eq!((r.count, r.local.len()), (1, 0));
        assert_eq!(fs::read_to_string(d.join("root/capsules/1.json")).unwrap(), "{}");
    }

    #[test]
    fn move_copies_without_overwriting() {
        let from = tmp("from");
        seed(&from);
        let chosen = tmp("chosen");
        fs::create_dir_all(chosen.join("Flowriter-data/history/abc")).unwrap();
        fs::write(chosen.join("Flowriter-data/history/abc/1.md"), "既有").unwrap();
        let t = move_data(&from, &chosen).unwrap();
        assert_eq!(fs::read_to_string(t.join("history/abc/1.md")).unwrap(), "既有", "不覆蓋");
        assert_eq!(fs::read_to_string(t.join("history/abc/name.txt")).unwrap(), "筆記.md");
        assert!(from.join("history/abc/1.md").exists(), "不刪舊資料");
        assert!(!t.join("elsewhere").exists());
        assert_eq!(move_data(&from, &from.join("sub")).unwrap_err(), "新位置不能在目前資料夾裡面");
        assert!(boot_pointer(&t).starts_with("{\"dataDir\":\""));
        assert_eq!(read_boot_pointer(&boot_pointer(&t)).unwrap(), t.to_string_lossy());
        assert_eq!(read_boot_pointer("{}"), None);
        assert_eq!(read_boot_pointer("x"), None);
    }
}
