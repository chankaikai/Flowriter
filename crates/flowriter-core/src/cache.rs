//! 瀏覽器快取的大小與清理。對應 `cache:size`／`cache:clear`。
//! Electron 版呼叫 Chromium 的 session API；Tauri 沒有這個 API，改成直接處理 WebView2 資料夾裡的快取目錄。
//! 只動快取類目錄（Cache、Code Cache、GPUCache…）；localStorage、IndexedDB、Cookie 都不在這些目錄裡，一律保留。

use std::fs;
use std::path::Path;

pub const CACHE_DIRS: [&str; 7] = ["Cache", "Code Cache", "GPUCache", "DawnCache", "GrShaderCache", "ShaderCache", "Service Worker/CacheStorage"];

pub fn dir_size(dir: &Path) -> u64 {
    let Ok(rd) = fs::read_dir(dir) else { return 0 };
    rd.flatten()
        .map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => dir_size(&e.path()),
            Ok(m) => m.len(),
            Err(_) => 0,
        })
        .sum()
}

pub fn cache_size(base: &Path) -> u64 {
    CACHE_DIRS.iter().map(|d| dir_size(&base.join(d))).sum()
}

fn clear_contents(dir: &Path) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        let p = e.path();
        // 正在被 WebView 使用的檔案會刪不掉：略過就好，下次再清
        if p.is_dir() {
            let _ = fs::remove_dir_all(&p);
        } else {
            let _ = fs::remove_file(&p);
        }
    }
}

/// 清空快取目錄的內容（保留目錄本身）。回傳 (清理前, 釋放)
pub fn clear_cache(base: &Path) -> (u64, u64) {
    let before = cache_size(base);
    for d in CACHE_DIRS {
        clear_contents(&base.join(d));
    }
    (before, before.saturating_sub(cache_size(base)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn size_and_clear_only_touch_cache_dirs() {
        let d = std::env::temp_dir().join(format!("fwcache-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("Cache/sub")).unwrap();
        fs::create_dir_all(d.join("Service Worker/CacheStorage/x")).unwrap();
        fs::create_dir_all(d.join("Local Storage")).unwrap();
        fs::write(d.join("Cache/a"), [0u8; 100]).unwrap();
        fs::write(d.join("Cache/sub/b"), [0u8; 50]).unwrap();
        fs::write(d.join("Service Worker/CacheStorage/x/c"), [0u8; 25]).unwrap();
        fs::write(d.join("Local Storage/keep"), [0u8; 999]).unwrap();
        assert_eq!(cache_size(&d), 175);
        assert_eq!(clear_cache(&d), (175, 175));
        assert_eq!(cache_size(&d), 0);
        assert!(d.join("Cache").is_dir(), "保留目錄本身");
        assert!(d.join("Local Storage/keep").exists(), "設定與接續位置不受影響");
        assert_eq!(clear_cache(&d), (0, 0));
        assert_eq!(cache_size(&d.join("nope")), 0);
    }
}
