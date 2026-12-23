//! 時間膠囊、加密抽屜、加密 sidecar（便條／參考／語音索引／段落上鎖）。
//! 對應 Electron 的 capsule:*、drawer:*、notes/refs/locks:read|write。磁碟格式與舊版相同。

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::{base64, json};

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn is_digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

// ---------------------------------------------------------------- 時間膠囊（軟鎖：依本機時鐘）

#[derive(Debug, Clone, PartialEq)]
pub struct CapsuleMeta {
    pub id: String,
    pub title: String,
    pub created_at: f64,
    pub unlock_at: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum CapsuleOpen {
    /// 還沒到期（附解鎖時間）
    Locked(f64),
    Opened { title: String, text: String },
    Failed,
}

pub struct Capsules {
    dir: PathBuf,
}

impl Capsules {
    /// `root`：資料根目錄（裡面會有 `capsules/`）
    pub fn new(root: impl AsRef<Path>) -> Self {
        Self { dir: root.as_ref().join("capsules") }
    }

    pub fn create(&self, title: &str, text: &str, unlock_at: f64) -> Option<String> {
        fs::create_dir_all(&self.dir).ok()?;
        let id = now_ms().to_string();
        let t: String = title.chars().take(80).collect();
        let body = format!(
            "{{\"id\":{},\"title\":{},\"text\":{},\"createdAt\":{},\"unlockAt\":{}}}",
            json::quote(&id),
            json::quote(&t),
            json::quote(text),
            id,
            json::num(unlock_at)
        );
        fs::write(self.dir.join(format!("{id}.json")), body).ok()?;
        Some(id)
    }

    fn load(&self, id: &str) -> Option<(String, String, f64, f64)> {
        let o = json::parse_flat_object(&fs::read_to_string(self.dir.join(format!("{id}.json"))).ok()?)?;
        let s = |k: &str| match o.get(k) {
            Some(json::Val::Str(v)) => Some(v.clone()),
            _ => None,
        };
        let n = |k: &str| match o.get(k) {
            Some(json::Val::Num(v)) => Some(*v),
            _ => None,
        };
        Some((s("title")?, s("text").unwrap_or_default(), n("createdAt").unwrap_or(0.0), n("unlockAt")?))
    }

    /// 依解鎖時間由近到遠；壞掉的檔案略過
    pub fn list(&self) -> Vec<CapsuleMeta> {
        let Ok(rd) = fs::read_dir(&self.dir) else { return Vec::new() };
        let mut out: Vec<CapsuleMeta> = rd
            .flatten()
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                let id = name.strip_suffix(".json").filter(|s| is_digits(s))?.to_string();
                let (title, _, created_at, unlock_at) = self.load(&id)?;
                Some(CapsuleMeta { id, title, created_at, unlock_at })
            })
            .collect();
        out.sort_by(|a, b| a.unlock_at.partial_cmp(&b.unlock_at).unwrap_or(std::cmp::Ordering::Equal));
        out
    }

    /// 到期前不回傳內容
    pub fn open(&self, id: &str) -> CapsuleOpen {
        if !is_digits(id) {
            return CapsuleOpen::Failed;
        }
        match self.load(id) {
            Some((_, _, _, unlock_at)) if (now_ms() as f64) < unlock_at => CapsuleOpen::Locked(unlock_at),
            Some((title, text, _, _)) => CapsuleOpen::Opened { title, text },
            None => CapsuleOpen::Failed,
        }
    }

    pub fn delete(&self, id: &str) -> bool {
        is_digits(id) && fs::remove_file(self.dir.join(format!("{id}.json"))).is_ok()
    }
}

// ---------------------------------------------------------------- 加密抽屜（只存取密文，加解密在前端）

pub struct Drawer {
    file: PathBuf,
}

impl Drawer {
    pub fn new(root: impl AsRef<Path>) -> Self {
        Self { file: root.as_ref().join("drawer.enc") }
    }
    pub fn read(&self) -> Option<String> {
        fs::read_to_string(&self.file).ok()
    }
    /// 先寫暫存檔再改名，避免寫到一半斷電留下壞檔
    pub fn write(&self, blob: &str) -> bool {
        let mut tmp = self.file.clone().into_os_string();
        tmp.push(".tmp");
        let tmp = PathBuf::from(tmp);
        fs::write(&tmp, blob).is_ok() && fs::rename(&tmp, &self.file).is_ok()
    }
}

// ---------------------------------------------------------------- sidecar（AES-256-GCM）

pub const MAGIC: &str = "FWENC1\n";

/// 加解密由外殼提供（RustCrypto 的 aes-gcm），核心只管格式：`FWENC1\n` + base64(iv(12) | tag(16) | 密文)。
pub trait Aead {
    /// 回傳 iv | tag | 密文
    fn seal(&self, plain: &[u8]) -> Vec<u8>;
    /// 輸入 iv | tag | 密文；金鑰不對或損壞回傳 None
    fn open(&self, raw: &[u8]) -> Option<Vec<u8>>;
}

pub fn encrypt_text(plain: &str, c: &dyn Aead) -> String {
    format!("{MAGIC}{}", base64::encode(&c.seal(plain.as_bytes())))
}

/// 沒有魔術字串的是舊的明文檔，原樣回傳；解不開回傳 None
pub fn decrypt_text(text: &str, c: &dyn Aead) -> Option<String> {
    let Some(b64) = text.strip_prefix(MAGIC) else { return Some(text.to_string()) };
    let raw = base64::decode(b64)?;
    if raw.len() < 28 {
        return None;
    }
    String::from_utf8(c.open(&raw)?).ok()
}

/// 讀：成功回傳明文 JSON 字串；檔案不存在或無法解密回傳空字串（前端當作「沒有資料」）
pub fn read_sidecar(file: &str, c: &dyn Aead) -> String {
    fs::read_to_string(file).ok().and_then(|t| decrypt_text(&t, c)).unwrap_or_default()
}

/// 寫：加密後先寫暫存檔再改名。回傳是否第一次建立資料夾（Windows 上外殼要把它設成隱藏）
pub fn write_sidecar(file: &str, json_text: &str, c: &dyn Aead) -> Option<bool> {
    let path = Path::new(file);
    let dir = path.parent()?;
    let fresh = !dir.exists();
    fs::create_dir_all(dir).ok()?;
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(format!(".{}.tmp", std::process::id()));
    let tmp = PathBuf::from(tmp);
    fs::write(&tmp, encrypt_text(json_text, c)).ok()?;
    fs::rename(&tmp, path).ok()?;
    Some(fresh)
}

/// 文件旁 `.inkwell/<name>.json`（notes／refs／locks）
pub fn sidecar_file(doc_path: &str, name: &str) -> String {
    let dir = Path::new(doc_path).parent().unwrap_or_else(|| Path::new(""));
    // 文件有自己的 `resource` 資料夾（資料夾式文件）：標注放 resource/tag，其他資料放 resource/data，整個資料夾一起傳就能保留
    if dir.join("resource").is_dir() {
        let sub = if name == "notes" { "tag" } else { "data" };
        return dir.join("resource").join(sub).join(format!("{name}.json")).to_string_lossy().into_owned();
    }
    dir.join(".inkwell").join(format!("{name}.json")).to_string_lossy().into_owned()
}

/// 各類 sidecar 的內容大小上限（字元數）：notes／locks 2,000,000，refs 4,000,000；沒有這個名字就不能寫
pub fn sidecar_limit(name: &str) -> Option<usize> {
    match name {
        "notes" | "locks" => Some(2_000_000),
        "refs" | "voice" => Some(4_000_000),
        "replay" => Some(8_000_000),
        "seal" => Some(1_000_000),
        _ => None,
    }
}

// ---------------------------------------------------------------- 語音便籤音檔（.inkwell/media/<id>.webm）

/// id 嚴格驗證（小寫英數 6–32 碼），不能跳出 media 資料夾
pub fn ok_voice_id(id: &str) -> bool {
    (6..=32).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
}

fn voice_audio(doc_path: &str, id: &str) -> PathBuf {
    let dir = Path::new(doc_path).parent().unwrap_or_else(|| Path::new(""));
    if dir.join("resource").is_dir() {
        return dir.join("resource").join("audio").join(format!("{id}.webm"));
    }
    dir.join(".inkwell").join("media").join(format!("{id}.webm"))
}

/// 1 位元組到 20,000,000 位元組；不覆蓋既有音檔
pub fn voice_save(doc_path: &str, id: &str, data: &[u8]) -> bool {
    if !ok_voice_id(id) || data.is_empty() || data.len() > 20_000_000 {
        return false;
    }
    let f = voice_audio(doc_path, id);
    let Some(dir) = f.parent() else { return false };
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    use std::io::Write;
    fs::OpenOptions::new().write(true).create_new(true).open(&f).and_then(|mut h| h.write_all(data)).is_ok()
}

pub fn voice_load(doc_path: &str, id: &str) -> Option<Vec<u8>> {
    if !ok_voice_id(id) {
        return None;
    }
    fs::read(voice_audio(doc_path, id)).ok()
}

pub fn voice_delete(doc_path: &str, id: &str) -> bool {
    ok_voice_id(id) && fs::remove_file(voice_audio(doc_path, id)).is_ok()
}

/// 讀金鑰檔（base64 的 32 位元組）；不存在或長度不對就用 `rand32` 產生新的存起來
pub fn load_or_create_key(file: &str, rand32: &dyn Fn() -> [u8; 32]) -> Option<[u8; 32]> {
    if let Some(b) = fs::read_to_string(file).ok().and_then(|t| base64::decode(t.trim())) {
        if let Ok(k) = <[u8; 32]>::try_from(b.as_slice()) {
            return Some(k);
        }
    }
    let k = rand32();
    if let Some(parent) = Path::new(file).parent() {
        fs::create_dir_all(parent).ok()?;
    }
    fs::write(file, base64::encode(&k)).ok()?;
    Some(k)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("fwstore-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn capsule_flow() {
        let d = tmp("cap");
        let c = Capsules::new(&d);
        assert!(c.list().is_empty());
        let future = (now_ms() + 3_600_000) as f64;
        let id = c.create(&"長".repeat(100), "給未來的自己\n\"你好\"", future).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(3)); // id 是毫秒時間，同一毫秒會撞號（舊版同樣）
        let past = c.create("已到期", "內文", 1000.0);
        assert!(past.is_some());
        let l = c.list();
        assert_eq!(l.len(), 2);
        assert_eq!(l[0].unlock_at, 1000.0, "依解鎖時間排序");
        assert_eq!(l.last().unwrap().title.chars().count(), 80);
        assert_eq!(c.open(&id), CapsuleOpen::Locked(future));
        let pid = past.unwrap();
        assert_eq!(c.open(&pid), CapsuleOpen::Opened { title: "已到期".into(), text: "內文".into() });
        assert_eq!(c.open("../x"), CapsuleOpen::Failed);
        assert_eq!(c.open("999"), CapsuleOpen::Failed);
        assert!(!c.delete("../x"));
        assert!(c.delete(&id));
        assert!(!c.delete(&id));
    }

    #[test]
    fn capsule_reads_files_written_by_electron() {
        let d = tmp("cap-js");
        fs::create_dir_all(d.join("capsules")).unwrap();
        // JSON.stringify 的輸出（含跳脫字元與 Unicode）
        fs::write(d.join("capsules/1700000000000.json"), r#"{"id":"1700000000000","title":"舊版","text":"a\nb\"c ","createdAt":1700000000000,"unlockAt":1700000001000}"#).unwrap();
        let c = Capsules::new(&d);
        assert_eq!(c.list()[0].title, "舊版");
        assert_eq!(c.open("1700000000000"), CapsuleOpen::Opened { title: "舊版".into(), text: "a\nb\"c\u{2028}".into() });
    }

    #[test]
    fn drawer_roundtrip() {
        let d = tmp("drawer");
        let w = Drawer::new(&d);
        assert!(w.read().is_none());
        assert!(w.write("密文一"));
        assert!(w.write("密文二"));
        assert_eq!(w.read().unwrap(), "密文二");
        assert!(!d.join("drawer.enc.tmp").exists());
    }

    /// 測試用的假加密：XOR 金鑰位元組、tag 重複金鑰位元組（金鑰不對就驗證失敗，像真的 GCM）
    struct Fake(u8);
    impl Aead for Fake {
        fn seal(&self, plain: &[u8]) -> Vec<u8> {
            let mut v = vec![7u8; 12];
            v.extend([self.0; 16]);
            v.extend(plain.iter().map(|b| b ^ self.0));
            v
        }
        fn open(&self, raw: &[u8]) -> Option<Vec<u8>> {
            (raw[12..28] == [self.0; 16]).then(|| raw[28..].iter().map(|b| b ^ self.0).collect())
        }
    }

    #[test]
    fn sidecar_format_and_legacy_plaintext() {
        let d = tmp("side");
        let f = d.join(".inkwell").join("notes.json");
        let f = f.to_str().unwrap();
        assert_eq!(read_sidecar(f, &Fake(1)), "", "不存在就是空字串");
        assert_eq!(write_sidecar(f, r#"{"a":"便條"}"#, &Fake(1)), Some(true));
        assert_eq!(write_sidecar(f, r#"{"a":"便條2"}"#, &Fake(1)), Some(false));
        let raw = fs::read_to_string(f).unwrap();
        assert!(raw.starts_with("FWENC1\n"));
        assert_eq!(read_sidecar(f, &Fake(1)), r#"{"a":"便條2"}"#);
        assert_eq!(read_sidecar(f, &Fake(2)), "", "金鑰不對讀不出來");
    }

    #[test]
    fn sidecar_legacy_plaintext_and_corrupt() {
        let d = tmp("legacy");
        let f = d.join("old.json");
        fs::write(&f, r#"{"x":1}"#).unwrap();
        assert_eq!(read_sidecar(f.to_str().unwrap(), &Fake(1)), r#"{"x":1}"#);
        fs::write(&f, "FWENC1\n!!!!").unwrap();
        assert_eq!(read_sidecar(f.to_str().unwrap(), &Fake(1)), "");
        fs::write(&f, "FWENC1\nAAAA").unwrap();
        assert_eq!(read_sidecar(f.to_str().unwrap(), &Fake(1)), "", "太短");
    }

    #[test]
    fn sidecar_paths_and_limits() {
        // 用 Path 比較：Windows 的分隔符是反斜線，字串比較會誤判
        assert_eq!(Path::new(&sidecar_file("/a/b/doc.md", "notes")), Path::new("/a/b/.inkwell/notes.json"));
        let bd = tmp("bundle_side");
        fs::create_dir_all(bd.join("resource")).unwrap();
        let doc = bd.join("x.md");
        let doc = doc.to_str().unwrap();
        assert_eq!(Path::new(&sidecar_file(doc, "notes")), bd.join("resource/tag/notes.json"));
        assert_eq!(Path::new(&sidecar_file(doc, "refs")), bd.join("resource/data/refs.json"));
        assert_eq!(sidecar_limit("refs"), Some(4_000_000));
        assert_eq!(sidecar_limit("voice"), Some(4_000_000));
        assert_eq!(sidecar_limit("other"), None);
    }

    #[test]
    fn voice_files() {
        let d = tmp("voice");
        let doc = d.join("doc.md");
        let doc = doc.to_str().unwrap();
        for bad in ["", "abc", "ABCDEF", "../../etc1", "a/b/c/d/e", &"a".repeat(33)] {
            assert!(!ok_voice_id(bad), "{bad}");
            assert!(!voice_save(doc, bad, b"x"));
        }
        assert!(!voice_save(doc, "abc123", b""), "空檔不收");
        assert!(voice_save(doc, "abc123", b"RIFF"));
        assert!(!voice_save(doc, "abc123", b"other"), "不覆蓋");
        assert_eq!(voice_load(doc, "abc123").unwrap(), b"RIFF");
        assert!(voice_load(doc, "zzz999").is_none());
        assert!(voice_delete(doc, "abc123"));
        assert!(!voice_delete(doc, "abc123"));
        assert!(d.join(".inkwell/media").is_dir());
    }

    #[test]
    fn key_file() {
        let d = tmp("key");
        let f = d.join("sidecar.key");
        let f = f.to_str().unwrap();
        let k = load_or_create_key(f, &|| [5u8; 32]).unwrap();
        assert_eq!(k, [5u8; 32]);
        assert_eq!(load_or_create_key(f, &|| [6u8; 32]).unwrap(), [5u8; 32], "已存在就沿用");
        fs::write(f, "短").unwrap();
        assert_eq!(load_or_create_key(f, &|| [6u8; 32]).unwrap(), [6u8; 32], "長度不對重建");
    }
}
