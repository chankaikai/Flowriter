//! 音樂庫與氛圍音。對應 `src/main/musicLib.ts`、`src/main/ambient.ts`。
//! 只複製、掃描、讀取，絕不刪除或改動使用者的音訊檔；「移除」只是從索引拿掉。
//! 索引檔 `library.json` 與 Electron 版同格式（`{version:1,tracks,playlists}`），可共用。

use std::fs;
use std::path::{Path, PathBuf};

use crate::jsonv::{self, Json};
use crate::{base64, json};

pub const MUSIC_EXTS: [&str; 9] = [".mp3", ".ogg", ".wav", ".m4a", ".flac", ".opus", ".aac", ".wma", ".webm"];
pub const IMG_EXTS: [&str; 5] = [".png", ".jpg", ".jpeg", ".webp", ".gif"];
pub const MAX_TRACK_BYTES: u64 = 200 * 1024 * 1024;
pub const MAX_COVER_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq)]
pub struct Track {
    pub id: String,
    pub file: String,
    pub title: String,
    pub added: f64,
    pub missing: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Playlist {
    pub id: String,
    pub name: String,
    pub icon: String,
    pub cover: Option<String>,
    pub track_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Index {
    pub tracks: Vec<Track>,
    pub playlists: Vec<Playlist>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct State {
    pub dir: String,
    pub is_default: bool,
    pub tracks: Vec<Track>,
    pub playlists: Vec<Playlist>,
}

fn norm(rel: &str) -> String {
    rel.replace('\\', "/")
}

fn ext_of(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    match base.rfind('.') {
        Some(i) if i > 0 => base[i..].to_lowercase(),
        _ => String::new(),
    }
}

fn stem_of(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    match base.rfind('.') {
        Some(i) if i > 0 => base[..i].to_string(),
        _ => base.to_string(),
    }
}

/// 曲名：檔名去副檔名，底線換空白
pub fn title_of(file: &str) -> String {
    let t = stem_of(file).split('_').collect::<Vec<_>>().join(" ");
    let t = t.trim();
    if t.is_empty() { file.to_string() } else { t.to_string() }
}

/// 相對路徑必須留在音樂庫資料夾內（索引檔可能被手改或同步工具弄壞）
pub fn inside(dir: &Path, rel: &str) -> Option<PathBuf> {
    let r = norm(rel);
    if r.is_empty() || r.starts_with('/') || r.contains(':') || r.split('/').any(|c| c == "..") {
        return None;
    }
    Some(dir.join(r))
}

fn cfg_path(root: &Path) -> PathBuf {
    root.join("music-config.json")
}
pub fn default_dir(root: &Path) -> PathBuf {
    root.join("music")
}

/// 音樂庫資料夾：設定檔裡有就用，沒有用預設
pub fn lib_dir(root: &Path) -> PathBuf {
    if let Ok(t) = fs::read_to_string(cfg_path(root)) {
        if let Some(d) = Json::parse(&t).and_then(|j| j.get("dir").and_then(Json::as_str).map(str::to_string)) {
            if !d.is_empty() {
                return PathBuf::from(d);
            }
        }
    }
    default_dir(root)
}

pub fn set_dir(root: &Path, dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    fs::write(cfg_path(root), format!("{{\"dir\":{}}}", json::quote(&dir.to_string_lossy()))).map_err(|e| e.to_string())
}

pub fn load_index(dir: &Path) -> Index {
    let Some(j) = fs::read_to_string(dir.join("library.json")).ok().and_then(|t| Json::parse(&t)) else { return Index::default() };
    let (Some(Json::Arr(ts)), Some(Json::Arr(ps))) = (j.get("tracks"), j.get("playlists")) else { return Index::default() };
    let sv = |j: &Json, k: &str| j.get(k).and_then(Json::as_str).map(str::to_string);
    let tracks = ts
        .iter()
        .filter_map(|t| {
            let (id, file) = (sv(t, "id")?, sv(t, "file")?);
            let title = sv(t, "title").unwrap_or_else(|| title_of(&file));
            Some(Track { id, file, title, added: t.get("added").and_then(Json::as_f64).unwrap_or(0.0), missing: false })
        })
        .collect();
    let playlists = ps
        .iter()
        .filter_map(|p| {
            let ids = match p.get("trackIds") {
                Some(Json::Arr(a)) => a.iter().filter_map(|x| x.as_str().map(str::to_string)).collect(),
                _ => Vec::new(),
            };
            Some(Playlist { id: sv(p, "id")?, name: sv(p, "name").unwrap_or_else(|| "未命名".into()), icon: sv(p, "icon").unwrap_or_else(|| "♪".into()), cover: sv(p, "cover").filter(|c| !c.is_empty()), track_ids: ids })
        })
        .collect();
    Index { tracks, playlists }
}

pub fn save_index(dir: &Path, idx: &Index) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tracks = Json::Arr(idx.tracks.iter().map(|t| jsonv::obj([("id", jsonv::s(&t.id)), ("file", jsonv::s(&t.file)), ("title", jsonv::s(&t.title)), ("added", jsonv::n(t.added))])).collect());
    let playlists = Json::Arr(
        idx.playlists
            .iter()
            .map(|p| {
                let mut kv = vec![("id".to_string(), jsonv::s(&p.id)), ("name".into(), jsonv::s(&p.name)), ("icon".into(), jsonv::s(&p.icon))];
                if let Some(c) = &p.cover {
                    kv.push(("cover".into(), jsonv::s(c)));
                }
                kv.push(("trackIds".into(), Json::Arr(p.track_ids.iter().map(|x| jsonv::s(x)).collect())));
                Json::Obj(kv)
            })
            .collect(),
    );
    let text = jsonv::obj([("version", jsonv::n(1.0)), ("tracks", tracks), ("playlists", playlists)]).stringify();
    let tmp = dir.join(format!("library.json.{}.tmp", std::process::id()));
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dir.join("library.json")).map_err(|e| e.to_string())
}

pub fn state(root: &Path, dir: &Path, idx: &Index) -> State {
    let tracks = idx.tracks.iter().map(|t| Track { missing: !inside(dir, &t.file).map(|p| p.exists()).unwrap_or(false), ..t.clone() }).collect();
    State { dir: dir.to_string_lossy().into_owned(), is_default: dir == default_dir(root), tracks, playlists: idx.playlists.clone() }
}

fn walk(dir: &Path, base: &Path, out: &mut Vec<String>, depth: usize) {
    if depth > 6 || out.len() > 20000 {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut ents: Vec<_> = rd.flatten().collect();
    ents.sort_by_key(|e| e.file_name());
    for e in ents {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || name == "covers" {
            continue;
        }
        let p = e.path();
        if p.is_dir() {
            walk(&p, base, out, depth + 1);
        } else if MUSIC_EXTS.contains(&ext_of(&name).as_str()) {
            if let Ok(r) = p.strip_prefix(base) {
                out.push(r.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/"));
            }
        }
    }
}

/// 匯入：已在音樂庫裡的直接登記；否則複製到 audio/（同名不同檔改名 `名稱 (2)`，絕不覆蓋）
pub fn import_files(dir: &Path, idx: &mut Index, srcs: &[PathBuf], now_ms: f64, new_id: &dyn Fn() -> String) -> Result<(), String> {
    let audio = dir.join("audio");
    fs::create_dir_all(&audio).map_err(|e| e.to_string())?;
    for src in srcs {
        let sname = src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let ext = ext_of(&sname);
        if !MUSIC_EXTS.contains(&ext.as_str()) {
            continue;
        }
        let rel = if let Ok(r) = src.strip_prefix(dir) {
            r.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/")
        } else {
            let stem = stem_of(&sname);
            let orig_ext = sname[stem.len()..].to_string();
            let mut name = sname.clone();
            let mut n = 1;
            while audio.join(&name).exists() {
                n += 1;
                name = format!("{stem} ({n}){orig_ext}");
            }
            fs::copy(src, audio.join(&name)).map_err(|e| e.to_string())?;
            format!("audio/{name}")
        };
        if !idx.tracks.iter().any(|t| norm(&t.file) == rel) {
            idx.tracks.push(Track { id: new_id(), title: title_of(&rel), file: rel, added: now_ms, missing: false });
        }
    }
    Ok(())
}

/// 掃描：新檔加入索引，已不存在的從索引拿掉（播放清單同步清理）。回傳 (新增, 移除)
pub fn scan(dir: &Path, idx: &mut Index, now_ms: f64, new_id: &dyn Fn() -> String) -> (usize, usize) {
    let mut found = Vec::new();
    walk(dir, dir, &mut found, 0);
    let rels: std::collections::BTreeSet<String> = found.into_iter().collect();
    let mut added = 0;
    for rel in &rels {
        if !idx.tracks.iter().any(|t| norm(&t.file) == *rel) {
            idx.tracks.push(Track { id: new_id(), file: rel.clone(), title: title_of(rel), added: now_ms, missing: false });
            added += 1;
        }
    }
    let gone: std::collections::HashSet<String> = idx.tracks.iter().filter(|t| !rels.contains(&norm(&t.file))).map(|t| t.id.clone()).collect();
    idx.tracks.retain(|t| !gone.contains(&t.id));
    for p in &mut idx.playlists {
        p.track_ids.retain(|id| !gone.contains(id));
    }
    (added, gone.len())
}

pub fn read_track(dir: &Path, idx: &Index, id: &str) -> Option<Vec<u8>> {
    let t = idx.tracks.iter().find(|t| t.id == id)?;
    let p = inside(dir, &t.file)?;
    let md = fs::metadata(&p).ok()?;
    if !md.is_file() || md.len() > MAX_TRACK_BYTES {
        return None;
    }
    fs::read(p).ok()
}

fn take(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

/// 儲存播放清單（清理輸入：最多 200 個、字串截長、封面必須在庫內、曲目必須存在）
pub fn save_playlists(dir: &Path, idx: &mut Index, input: Vec<Playlist>, new_id: &dyn Fn() -> String) {
    let ids: std::collections::HashSet<&String> = idx.tracks.iter().map(|t| &t.id).collect();
    let out: Vec<Playlist> = input
        .into_iter()
        .take(200)
        .map(|p| Playlist {
            id: take(&if p.id.is_empty() { new_id() } else { p.id }, 32),
            name: take(&if p.name.is_empty() { "未命名".to_string() } else { p.name }, 60),
            icon: take(&if p.icon.is_empty() { "♪".to_string() } else { p.icon }, 8),
            cover: p.cover.filter(|c| inside(dir, c).is_some()),
            track_ids: p.track_ids.into_iter().filter(|x| ids.contains(x)).collect(),
        })
        .collect();
    idx.playlists = out;
}

pub fn remove_track(idx: &mut Index, id: &str) {
    idx.tracks.retain(|t| t.id != id);
    for p in &mut idx.playlists {
        p.track_ids.retain(|x| x != id);
    }
}

/// 複製封面圖到 covers/，回傳相對路徑
pub fn add_cover(dir: &Path, src: &Path, id: &str) -> Option<String> {
    let name = src.file_name()?.to_string_lossy().into_owned();
    let ext = ext_of(&name);
    if !IMG_EXTS.contains(&ext.as_str()) || fs::metadata(src).ok()?.len() > MAX_COVER_BYTES {
        return None;
    }
    fs::create_dir_all(dir.join("covers")).ok()?;
    let rel = format!("covers/{id}{ext}");
    fs::copy(src, dir.join(&rel)).ok()?;
    Some(rel)
}

pub fn cover_data(dir: &Path, rel: &str) -> Option<String> {
    let p = inside(dir, rel)?;
    let ext = ext_of(rel);
    if !IMG_EXTS.contains(&ext.as_str()) || !p.is_file() {
        return None;
    }
    let e = &ext[1..];
    let mime = if e == "jpg" { "jpeg" } else { e };
    Some(format!("data:image/{mime};base64,{}", base64::encode(&fs::read(p).ok()?)))
}

// ---------- 氛圍音 ----------

pub const AMBIENT_KINDS: [&str; 12] = ["rain", "ocean", "wind", "fire", "cafe", "fan", "night", "forest", "stream", "white", "pink", "brown"];
pub const AMBIENT_EXTS: [&str; 6] = [".ogg", ".mp3", ".wav", ".m4a", ".flac", ".opus"];
pub const AMBIENT_MAX: u64 = 60 * 1024 * 1024;

/// 先找使用者匯入的，再找隨程式附帶的。回傳 (路徑, 來源 "user" | "bundled")
pub fn ambient_find(user_dir: &Path, bundled_dir: Option<&Path>, kind: &str) -> Option<(PathBuf, &'static str)> {
    if !AMBIENT_KINDS.contains(&kind) {
        return None;
    }
    let mut dirs: Vec<(&Path, &'static str)> = vec![(user_dir, "user")];
    if let Some(b) = bundled_dir {
        dirs.push((b, "bundled"));
    }
    for (d, source) in dirs {
        for e in AMBIENT_EXTS {
            let p = d.join(format!("{kind}{e}"));
            if p.exists() {
                return Some((p, source));
            }
        }
    }
    None
}

pub fn ambient_list(user_dir: &Path, bundled_dir: Option<&Path>) -> Vec<(String, &'static str)> {
    AMBIENT_KINDS.iter().filter_map(|k| ambient_find(user_dir, bundled_dir, k).map(|(_, s)| (k.to_string(), s))).collect()
}

pub fn ambient_read(user_dir: &Path, bundled_dir: Option<&Path>, kind: &str) -> Option<Vec<u8>> {
    let (p, _) = ambient_find(user_dir, bundled_dir, kind)?;
    if fs::metadata(&p).ok()?.len() > AMBIENT_MAX {
        return None;
    }
    fs::read(p).ok()
}

pub fn ambient_remove(user_dir: &Path, kind: &str) -> bool {
    if !AMBIENT_KINDS.contains(&kind) {
        return false;
    }
    for e in AMBIENT_EXTS {
        let _ = fs::remove_file(user_dir.join(format!("{kind}{e}")));
    }
    true
}

/// 匯入錄音檔：先清掉這個種類舊的使用者檔，再複製
pub fn ambient_import(user_dir: &Path, kind: &str, src: &Path) -> bool {
    if !AMBIENT_KINDS.contains(&kind) {
        return false;
    }
    let ext = ext_of(&src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    if !AMBIENT_EXTS.contains(&ext.as_str()) || fs::metadata(src).map(|m| m.len() > AMBIENT_MAX).unwrap_or(true) {
        return false;
    }
    if fs::create_dir_all(user_dir).is_err() {
        return false;
    }
    ambient_remove(user_dir, kind);
    fs::copy(src, user_dir.join(format!("{kind}{ext}"))).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("fwmusic-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }
    fn ids() -> impl Fn() -> String {
        let c = Cell::new(0);
        move || {
            c.set(c.get() + 1);
            format!("id{}", c.get())
        }
    }

    #[test]
    fn titles_and_paths() {
        assert_eq!(title_of("audio/my_song__x.mp3"), "my song  x");
        assert_eq!(title_of("a\\b\\夜曲.flac"), "夜曲");
        assert_eq!(title_of(".mp3"), ".mp3");
        for (p, ok) in [("audio/a.mp3", true), ("a\\b.mp3", true), ("../x", false), ("a/../../x", false), ("/abs", false), ("C:/x", false), ("", false)] {
            assert_eq!(inside(Path::new("/lib"), p).is_some(), ok, "{p}");
        }
    }

    #[test]
    fn index_roundtrip_and_electron_format() {
        let d = tmp("idx");
        assert_eq!(load_index(&d), Index::default());
        fs::write(d.join("library.json"), "{\n  \"version\": 1,\n  \"tracks\": [{\"id\":\"a1\",\"file\":\"audio\\\\x.mp3\",\"title\":\"X\",\"added\":1700000000000},{\"nope\":1}],\n  \"playlists\": [{\"id\":\"p1\",\"name\":\"跑步\",\"icon\":\"🏃\",\"cover\":\"covers/c.png\",\"trackIds\":[\"a1\",5]}]\n}").unwrap();
        let idx = load_index(&d);
        assert_eq!(idx.tracks.len(), 1);
        assert_eq!(idx.tracks[0].file, "audio\\x.mp3");
        assert_eq!(idx.playlists[0].track_ids, vec!["a1"]);
        save_index(&d, &idx).unwrap();
        assert_eq!(load_index(&d), idx);
        fs::write(d.join("library.json"), "garbage").unwrap();
        assert_eq!(load_index(&d), Index::default());
    }

    #[test]
    fn import_never_overwrites_and_registers_in_place() {
        let root = tmp("imp");
        let lib = root.join("lib");
        let outside = root.join("outside");
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("song.mp3"), "A").unwrap();
        fs::write(outside.join("notes.txt"), "no").unwrap();
        let mut idx = Index::default();
        let id = ids();
        import_files(&lib, &mut idx, &[outside.join("song.mp3"), outside.join("notes.txt")], 5.0, &id).unwrap();
        fs::write(outside.join("song.mp3"), "B").unwrap();
        import_files(&lib, &mut idx, &[outside.join("song.mp3")], 6.0, &id).unwrap();
        assert_eq!(idx.tracks.iter().map(|t| t.file.as_str()).collect::<Vec<_>>(), vec!["audio/song.mp3", "audio/song (2).mp3"]);
        assert_eq!(fs::read_to_string(lib.join("audio/song.mp3")).unwrap(), "A");
        assert_eq!(fs::read_to_string(lib.join("audio/song (2).mp3")).unwrap(), "B");
        // 已經在庫裡：只登記，不重複
        import_files(&lib, &mut idx, &[lib.join("audio/song.mp3")], 7.0, &id).unwrap();
        assert_eq!(idx.tracks.len(), 2);
        fs::write(lib.join("audio/new.ogg"), "C").unwrap();
        import_files(&lib, &mut idx, &[lib.join("audio/new.ogg")], 8.0, &id).unwrap();
        assert_eq!(idx.tracks[2].file, "audio/new.ogg");
        assert_eq!(idx.tracks[2].title, "new");
    }

    #[test]
    fn scan_adds_and_removes_but_never_deletes_files() {
        let lib = tmp("scan");
        fs::create_dir_all(lib.join("audio/deep")).unwrap();
        fs::create_dir_all(lib.join("covers")).unwrap();
        fs::create_dir_all(lib.join(".hidden")).unwrap();
        fs::write(lib.join("audio/a.mp3"), "1").unwrap();
        fs::write(lib.join("audio/deep/b.FLAC"), "2").unwrap();
        fs::write(lib.join("audio/readme.txt"), "x").unwrap();
        fs::write(lib.join("covers/c.mp3"), "skip").unwrap();
        fs::write(lib.join(".hidden/h.mp3"), "skip").unwrap();
        let mut idx = Index {
            tracks: vec![Track { id: "old".into(), file: "audio\\a.mp3".into(), title: "a".into(), added: 1.0, missing: false }, Track { id: "gone".into(), file: "audio/missing.mp3".into(), title: "m".into(), added: 1.0, missing: false }],
            playlists: vec![Playlist { id: "p".into(), name: "n".into(), icon: "♪".into(), cover: None, track_ids: vec!["old".into(), "gone".into()] }],
        };
        let id = ids();
        let (added, removed) = scan(&lib, &mut idx, 9.0, &id);
        assert_eq!((added, removed), (1, 1));
        assert_eq!(idx.tracks.iter().map(|t| t.file.as_str()).collect::<Vec<_>>(), vec!["audio\\a.mp3", "audio/deep/b.FLAC"]);
        assert_eq!(idx.playlists[0].track_ids, vec!["old"]);
        assert!(lib.join("audio/a.mp3").exists());
        let st = state(&lib, &lib, &idx);
        assert!(st.tracks.iter().all(|t| !t.missing));
    }

    #[test]
    fn read_remove_playlists_covers() {
        let root = tmp("misc");
        let lib = lib_dir(&root);
        assert_eq!(lib, root.join("music"));
        let other = root.join("其他");
        set_dir(&root, &other).unwrap();
        assert_eq!(lib_dir(&root), other);
        assert!(!state(&root, &other, &Index::default()).is_default);
        fs::write(other.join("t.mp3"), "snd").unwrap();
        let mut idx = Index { tracks: vec![Track { id: "t".into(), file: "t.mp3".into(), title: "t".into(), added: 0.0, missing: false }, Track { id: "evil".into(), file: "../x.mp3".into(), title: "e".into(), added: 0.0, missing: false }], playlists: vec![] };
        assert_eq!(read_track(&other, &idx, "t").unwrap(), b"snd");
        assert_eq!(read_track(&other, &idx, "evil"), None);
        assert_eq!(read_track(&other, &idx, "nope"), None);
        assert!(state(&root, &other, &idx).tracks[1].missing);
        let id = ids();
        let long = "名".repeat(100);
        save_playlists(&other, &mut idx, vec![Playlist { id: String::new(), name: long, icon: String::new(), cover: Some("../steal.png".into()), track_ids: vec!["t".into(), "ghost".into()] }, Playlist { id: "keep".into(), name: String::new(), icon: "🎵".into(), cover: Some("covers/c.png".into()), track_ids: vec![] }], &id);
        assert_eq!((idx.playlists[0].id.as_str(), idx.playlists[0].name.chars().count(), idx.playlists[0].icon.as_str(), idx.playlists[0].cover.clone(), idx.playlists[0].track_ids.clone()), ("id1", 60, "♪", None, vec!["t".to_string()]));
        assert_eq!((idx.playlists[1].name.as_str(), idx.playlists[1].cover.as_deref()), ("未命名", Some("covers/c.png")));
        remove_track(&mut idx, "t");
        assert!(idx.playlists[0].track_ids.is_empty());
        assert!(other.join("t.mp3").exists(), "只動索引不刪檔");
        let img = root.join("pic.JPG");
        fs::write(&img, [1u8, 2, 3]).unwrap();
        let rel = add_cover(&other, &img, "abc").unwrap();
        assert_eq!(rel, "covers/abc.jpg");
        assert_eq!(cover_data(&other, &rel).unwrap(), "data:image/jpeg;base64,AQID");
        assert_eq!(cover_data(&other, "../pic.JPG"), None);
        assert_eq!(cover_data(&other, "t.mp3"), None);
        fs::write(root.join("x.bmp"), "x").unwrap();
        assert_eq!(add_cover(&other, &root.join("x.bmp"), "z"), None);
    }

    #[test]
    fn ambient_prefers_user_over_bundled() {
        let root = tmp("amb");
        let (u, b) = (root.join("user"), root.join("bundled"));
        fs::create_dir_all(&b).unwrap();
        fs::write(b.join("rain.ogg"), "B").unwrap();
        fs::write(b.join("fire.mp3"), "F").unwrap();
        fs::write(b.join("junk.ogg"), "J").unwrap();
        assert_eq!(ambient_list(&u, Some(&b)), vec![("rain".to_string(), "bundled"), ("fire".to_string(), "bundled")]);
        let src = root.join("my.wav");
        fs::write(&src, "U").unwrap();
        assert!(ambient_import(&u, "rain", &src));
        assert_eq!(ambient_read(&u, Some(&b), "rain").unwrap(), b"U");
        assert_eq!(ambient_find(&u, Some(&b), "rain").unwrap().1, "user");
        let src2 = root.join("my2.mp3");
        fs::write(&src2, "U2").unwrap();
        assert!(ambient_import(&u, "rain", &src2));
        assert!(!u.join("rain.wav").exists(), "舊檔被取代");
        assert!(ambient_remove(&u, "rain"));
        assert_eq!(ambient_read(&u, Some(&b), "rain").unwrap(), b"B");
        assert!(!ambient_import(&u, "bogus", &src) && !ambient_remove(&u, "bogus") && ambient_find(&u, None, "bogus").is_none());
        assert!(!ambient_import(&u, "fan", &root.join("nonexistent.wav")));
        fs::write(root.join("a.txt"), "x").unwrap();
        assert!(!ambient_import(&u, "fan", &root.join("a.txt")));
    }
}
