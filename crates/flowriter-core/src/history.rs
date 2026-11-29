//! 版本快照（時光機）：對應 Electron 的 history:* 十一條 IPC。
//!
//! 磁碟格式與舊版完全相同，所以升級後直接讀得到舊快照：
//! `<root>/history/<sha1(路徑)前16碼>/{<毫秒>.md, <毫秒>.tag, name.txt, dismissed.json}`。
//! `root` 由外殼決定（Electron 版是 userData；Tauri 版可以指向同一個資料夾以共用）。

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::{json, sha1::sha1_hex};

pub const HIST_KEEP: usize = 200;

#[derive(Debug, Clone, Default)]
pub struct HistOpts {
    pub keep: Option<i64>,
    pub overwrite: bool,
    pub retain_days: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryItem {
    pub ts: u64,
    pub size: u64,
    pub tag: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryIndexItem {
    pub key: String,
    pub name: String,
    pub ts: u64,
    pub size: u64,
}

/// `history:save` 的結果：Electron 端對應 true / false / 'full'
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SaveResult {
    Saved,
    Unchanged,
    Full,
    Failed,
}

pub struct History {
    root: PathBuf,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn snap_ts(name: &str) -> Option<u64> {
    let stem = name.strip_suffix(".md")?;
    if stem.is_empty() || !stem.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    stem.parse().ok()
}

fn base_name(p: &str) -> String {
    Path::new(p).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| p.to_string())
}

impl History {
    /// `root`：資料根目錄（裡面會有 `history/`）
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    fn base(&self) -> PathBuf {
        self.root.join("history")
    }

    /// 一份文件對應的資料夾名：路徑字串的 SHA-1 前 16 碼
    pub fn key_of(path: &str) -> String {
        sha1_hex(path.as_bytes())[..16].to_string()
    }

    fn dir(&self, p: &str) -> PathBuf {
        self.base().join(Self::key_of(p))
    }

    fn sorted_snaps(dir: &Path) -> Vec<u64> {
        let mut v: Vec<u64> = fs::read_dir(dir).map(|rd| rd.flatten().filter_map(|e| snap_ts(&e.file_name().to_string_lossy())).collect()).unwrap_or_default();
        v.sort_unstable();
        v
    }

    fn tag_of(dir: &Path, ts: u64) -> Option<String> {
        let t = fs::read_to_string(dir.join(format!("{ts}.tag"))).ok()?;
        let t = t.trim();
        (!t.is_empty()).then(|| t.to_string())
    }

    /// 回傳 Ok(Some(ts))＝已寫入（或 force 時回報最近一版）；Ok(None)＝內容沒變；Err(())＝已達上限
    fn write(&self, p: &str, content: &str, force: bool, o: &HistOpts) -> std::io::Result<Result<Option<u64>, ()>> {
        let keep = o.keep.filter(|k| *k != 0).unwrap_or(HIST_KEEP as i64).clamp(10, 2000) as usize;
        let dir = self.dir(p);
        fs::create_dir_all(&dir)?;
        let _ = fs::write(dir.join("name.txt"), base_name(p));
        let names = Self::sorted_snaps(&dir);
        if let Some(last) = names.last() {
            if fs::read_to_string(dir.join(format!("{last}.md")))? == content {
                return Ok(Ok(if force { Some(*last) } else { None }));
            }
        }
        // 保留天數：超過的非里程碑版本直接清掉
        let mut all = names.clone();
        if let Some(days) = o.retain_days.filter(|d| *d > 0) {
            let cutoff = now_ms().saturating_sub(days as u64 * 86_400_000);
            for t in names.iter().copied() {
                if t < cutoff && Self::tag_of(&dir, t).is_none() {
                    all.retain(|x| *x != t);
                    let _ = fs::remove_file(dir.join(format!("{t}.md")));
                }
            }
        }
        if all.len() >= keep && !o.overwrite && all.iter().any(|t| Self::tag_of(&dir, *t).is_none()) {
            return Ok(Err(()));
        }
        let ts = now_ms();
        fs::write(dir.join(format!("{ts}.md")), content)?;
        // 只保留最近 keep 份；有標籤的里程碑不會被清掉
        let mut i = 0;
        while all.len() >= keep && i < all.len() {
            if Self::tag_of(&dir, all[i]).is_some() {
                i += 1;
                continue;
            }
            let t = all.remove(i);
            let _ = fs::remove_file(dir.join(format!("{t}.md")));
        }
        Ok(Ok(Some(ts)))
    }

    pub fn save(&self, p: &str, content: &str, o: &HistOpts) -> SaveResult {
        match self.write(p, content, false, o) {
            Ok(Ok(Some(_))) => SaveResult::Saved,
            Ok(Ok(None)) => SaveResult::Unchanged,
            Ok(Err(())) => SaveResult::Full,
            Err(_) => SaveResult::Failed,
        }
    }

    /// 刪除指定版本（連同標籤），回傳實際刪掉幾份
    pub fn delete(&self, p: &str, tss: &[f64]) -> usize {
        let dir = self.dir(p);
        let mut n = 0;
        for t in tss {
            if !t.is_finite() || t.floor() <= 0.0 {
                continue;
            }
            let ts = t.floor() as u64;
            if fs::remove_file(dir.join(format!("{ts}.md"))).is_ok() {
                n += 1;
            }
            let _ = fs::remove_file(dir.join(format!("{ts}.tag")));
        }
        n
    }

    /// 清空這份文件的所有版本，回傳刪掉幾份
    pub fn clear(&self, p: &str) -> usize {
        let dir = self.dir(p);
        let Ok(rd) = fs::read_dir(&dir) else { return 0 };
        let mut n = 0;
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            let is_md = snap_ts(&name).is_some();
            let is_tag = name.strip_suffix(".tag").map(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())).unwrap_or(false);
            if is_md || is_tag {
                let _ = fs::remove_file(e.path());
                if is_md {
                    n += 1;
                }
            }
        }
        n
    }

    pub fn dismissed(&self, p: &str) -> Vec<String> {
        fs::read_to_string(self.dir(p).join("dismissed.json")).ok().and_then(|s| json::parse_string_array(&s)).unwrap_or_default()
    }

    pub fn dismiss(&self, p: &str, keys: &[String]) -> bool {
        let dir = self.dir(p);
        if fs::create_dir_all(&dir).is_err() {
            return false;
        }
        let mut cur = self.dismissed(p);
        for k in keys.iter().take(5000) {
            if !cur.contains(k) {
                cur.push(k.clone());
            }
        }
        fs::write(dir.join("dismissed.json"), json::stringify_string_array(&cur)).is_ok()
    }

    /// 把目前內容存成有名字的里程碑（內容與最近一版相同時，直接替那一版加標籤）
    pub fn milestone(&self, p: &str, content: &str, tag: &str) -> bool {
        let o = HistOpts { overwrite: true, ..Default::default() };
        let Ok(Ok(Some(ts))) = self.write(p, content, true, &o) else { return false };
        let t: String = tag.trim().chars().take(60).collect();
        fs::write(self.dir(p).join(format!("{ts}.tag")), t).is_ok()
    }

    /// 由舊到新
    pub fn list(&self, p: &str) -> Vec<HistoryItem> {
        let dir = self.dir(p);
        Self::sorted_snaps(&dir)
            .into_iter()
            .filter_map(|ts| Some(HistoryItem { ts, size: fs::metadata(dir.join(format!("{ts}.md"))).ok()?.len(), tag: Self::tag_of(&dir, ts) }))
            .collect()
    }

    pub fn read(&self, p: &str, ts: f64) -> Option<String> {
        fs::read_to_string(self.dir(p).join(format!("{}.md", ts.floor() as u64))).ok()
    }

    /// 最近 limit 版（上限 120）的全文，新到舊
    pub fn read_all(&self, p: &str, limit: usize) -> Vec<(u64, String)> {
        let dir = self.dir(p);
        let mut names = Self::sorted_snaps(&dir);
        names.reverse();
        names.truncate(limit.min(120));
        names.into_iter().filter_map(|ts| Some((ts, fs::read_to_string(dir.join(format!("{ts}.md"))).ok()?))).collect()
    }

    /// 所有文件的快照索引（不含內容），給「那年今天」用
    pub fn index(&self) -> Vec<HistoryIndexItem> {
        let mut out = Vec::new();
        let Ok(rd) = fs::read_dir(self.base()) else { return out };
        for e in rd.flatten() {
            let key = e.file_name().to_string_lossy().into_owned();
            let dir = e.path();
            let name = fs::read_to_string(dir.join("name.txt")).unwrap_or_else(|_| "未命名".into());
            for ts in Self::sorted_snaps(&dir) {
                if let Ok(m) = fs::metadata(dir.join(format!("{ts}.md"))) {
                    out.push(HistoryIndexItem { key: key.clone(), name: name.clone(), ts, size: m.len() });
                }
            }
        }
        out
    }

    pub fn read_key(&self, key: &str, ts: f64) -> Option<String> {
        if key.len() != 16 || !key.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
            return None;
        }
        fs::read_to_string(self.base().join(key).join(format!("{}.md", ts.floor() as u64))).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::thread::sleep;
    use std::time::Duration;

    fn h(tag: &str) -> History {
        let d = std::env::temp_dir().join(format!("fwhist-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        History::new(d)
    }
    fn tick() {
        sleep(Duration::from_millis(3));
    }

    #[test]
    fn key_matches_node_sha1() {
        assert_eq!(History::key_of("C:\\Users\\a\\doc.md"), "46a41cefdd2f45d0");
        assert_eq!(History::key_of("/home/u/筆記.md"), "fccf4ac873cd92fd");
    }

    #[test]
    fn save_dedupes_and_lists() {
        let h = h("save");
        let o = HistOpts::default();
        assert_eq!(h.save("/a/x.md", "v1", &o), SaveResult::Saved);
        assert_eq!(h.save("/a/x.md", "v1", &o), SaveResult::Unchanged);
        tick();
        assert_eq!(h.save("/a/x.md", "v2 長一點", &o), SaveResult::Saved);
        let l = h.list("/a/x.md");
        assert_eq!(l.len(), 2);
        assert!(l[0].ts < l[1].ts);
        assert_eq!(l[0].size, 2);
        assert_eq!(h.read("/a/x.md", l[1].ts as f64).unwrap(), "v2 長一點");
        assert!(h.read("/a/x.md", 5.0).is_none());
        let all = h.read_all("/a/x.md", 10);
        assert_eq!(all[0].1, "v2 長一點");
        assert_eq!(all.len(), 2);
        assert_eq!(h.read_all("/a/x.md", 1).len(), 1);
    }

    #[test]
    fn full_asks_before_overwriting_and_keeps_milestones() {
        let h = h("full");
        let p = "/a/full.md";
        let o = HistOpts { keep: Some(10), ..Default::default() };
        for i in 0..10 {
            assert_eq!(h.save(p, &format!("v{i}"), &o), SaveResult::Saved);
            tick();
        }
        assert_eq!(h.save(p, "v10", &o), SaveResult::Full, "達上限且尚未同意覆蓋");
        assert_eq!(h.list(p).len(), 10);
        // 同意覆蓋：最舊的被擠掉
        let o2 = HistOpts { keep: Some(10), overwrite: true, ..Default::default() };
        assert_eq!(h.save(p, "v10", &o2), SaveResult::Saved);
        let l = h.list(p);
        assert_eq!(l.len(), 10);
        assert_eq!(h.read(p, l[0].ts as f64).unwrap(), "v1");
        // 里程碑不會被擠掉
        tick();
        assert!(h.milestone(p, "v10", "定稿"));
        assert_eq!(h.list(p).iter().filter(|i| i.tag.as_deref() == Some("定稿")).count(), 1);
        for i in 11..40 {
            tick();
            h.save(p, &format!("v{i}"), &o2);
        }
        assert!(h.list(p).iter().any(|i| i.tag.as_deref() == Some("定稿")), "里程碑要一直在");
    }

    #[test]
    fn milestone_tags_latest_when_unchanged() {
        let h = h("mile");
        h.save("/m.md", "same", &HistOpts::default());
        assert!(h.milestone("/m.md", "same", "  草稿一  "));
        let l = h.list("/m.md");
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].tag.as_deref(), Some("草稿一"));
    }

    #[test]
    fn delete_clear_dismiss() {
        let h = h("del");
        let p = "/d.md";
        for i in 0..3 {
            h.save(p, &format!("{i}"), &HistOpts::default());
            tick();
        }
        let l = h.list(p);
        assert_eq!(h.delete(p, &[l[0].ts as f64, -1.0, f64::NAN, 1.0]), 1);
        assert!(h.dismiss(p, &["k1".into(), "含\"引號".into()]));
        assert!(h.dismiss(p, &["k1".into(), "k2".into()]));
        assert_eq!(h.dismissed(p), vec!["k1", "含\"引號", "k2"]);
        assert_eq!(h.clear(p), 2);
        assert!(h.list(p).is_empty());
        assert_eq!(h.dismissed(p).len(), 3, "清空版本不動隱藏清單");
        assert!(h.dismissed("/none.md").is_empty());
    }

    #[test]
    fn index_and_read_key() {
        let h = h("idx");
        h.save("/x/一.md", "aaa", &HistOpts::default());
        h.save("/x/二.md", "bbbb", &HistOpts::default());
        let mut idx = h.index();
        idx.sort_by(|a, b| a.name.cmp(&b.name));
        assert_eq!(idx.iter().map(|i| (i.name.as_str(), i.size)).collect::<Vec<_>>(), vec![("一.md", 3), ("二.md", 4)]);
        assert_eq!(h.read_key(&idx[0].key, idx[0].ts as f64).unwrap(), "aaa");
        assert!(h.read_key("../../etc/passwd", 1.0).is_none());
        assert!(h.read_key("ZZZZZZZZZZZZZZZZ", 1.0).is_none());
    }
}
