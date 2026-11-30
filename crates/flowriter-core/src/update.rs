//! 自動更新：從 GitHub Releases 檢查新版。對應 `src/main/updater.ts`、`src/shared/update.ts`。
//!
//! 行為與 Electron 版相同：只檢查不自動下載；發現新版先提示，使用者按「立即更新」才下載，
//! 下載完再按「重啟並安裝」；背景檢查失敗（沒網路等）不打擾，手動檢查或下載中失敗才顯示原因。
//! 這裡是純邏輯（版本比較、解析 Release、挑安裝檔、狀態機、SHA-256 校驗），網路與啟動安裝程式在外殼。

use std::cmp::Ordering;

use crate::jsonv::Json;

pub const REPO: &str = "chankaikai/Flowriter";

// ---------- SHA-256（校驗下載的安裝檔；GitHub 的 asset 會附 `digest: "sha256:…"`） ----------

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
    0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
    0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/// 可分段餵資料的 SHA-256（下載時邊收邊算，不必把整個安裝檔放進記憶體）
pub struct Sha256 {
    h: [u32; 8],
    buf: Vec<u8>,
    len: u64,
}

impl Default for Sha256 {
    fn default() -> Self {
        Self::new()
    }
}

impl Sha256 {
    pub fn new() -> Self {
        Self { h: [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], buf: Vec::new(), len: 0 }
    }

    fn block(&mut self, b: &[u8]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([b[i * 4], b[i * 4 + 1], b[i * 4 + 2], b[i * 4 + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut bb, mut c, mut d, mut e, mut f, mut g, mut h] = self.h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let t1 = h.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & bb) ^ (a & c) ^ (bb & c);
            let t2 = s0.wrapping_add(maj);
            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = bb;
            bb = a;
            a = t1.wrapping_add(t2);
        }
        for (x, v) in self.h.iter_mut().zip([a, bb, c, d, e, f, g, h]) {
            *x = x.wrapping_add(v);
        }
    }

    pub fn update(&mut self, data: &[u8]) {
        self.len += data.len() as u64;
        self.buf.extend_from_slice(data);
        let full = self.buf.len() / 64 * 64;
        let blocks: Vec<u8> = self.buf.drain(..full).collect();
        for c in blocks.chunks(64) {
            self.block(c);
        }
    }

    pub fn finish_hex(mut self) -> String {
        let bits = self.len * 8;
        let mut tail = std::mem::take(&mut self.buf);
        tail.push(0x80);
        while tail.len() % 64 != 56 {
            tail.push(0);
        }
        tail.extend_from_slice(&bits.to_be_bytes());
        for c in tail.chunks(64) {
            self.block(c);
        }
        self.h.iter().map(|x| format!("{x:08x}")).collect()
    }
}

pub fn sha256_hex(data: &[u8]) -> String {
    let mut s = Sha256::new();
    s.update(data);
    s.finish_hex()
}

/// GitHub asset 的 `digest` 欄位（`sha256:<64 位十六進位>`）→ 小寫十六進位
pub fn parse_digest(d: &str) -> Option<String> {
    let h = d.strip_prefix("sha256:")?.to_lowercase();
    (h.len() == 64 && h.chars().all(|c| c.is_ascii_hexdigit())).then_some(h)
}

// ---------- 版本與 Release ----------

fn parts(v: &str) -> (Vec<u64>, bool) {
    let v = v.trim().trim_start_matches(['v', 'V']);
    let (core, pre) = match v.split_once('-') {
        Some((c, _)) => (c, true),
        None => (v, false),
    };
    (core.split('.').map(|p| p.chars().take_while(char::is_ascii_digit).collect::<String>().parse().unwrap_or(0)).collect(), pre)
}

/// 語意版本比較：數字逐段比；同版本時正式版大於預覽版（`1.0.0` > `1.0.0-beta`）
pub fn compare_versions(a: &str, b: &str) -> Ordering {
    let ((pa, prea), (pb, preb)) = (parts(a), parts(b));
    for i in 0..pa.len().max(pb.len()) {
        match pa.get(i).unwrap_or(&0).cmp(pb.get(i).unwrap_or(&0)) {
            Ordering::Equal => {}
            o => return o,
        }
    }
    preb.cmp(&prea)
}

pub fn is_newer(current: &str, candidate: &str) -> bool {
    compare_versions(candidate, current) == Ordering::Greater
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Asset {
    pub name: String,
    pub url: String,
    pub size: u64,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Release {
    pub version: String,
    pub notes: Option<String>,
    pub assets: Vec<Asset>,
}

/// 更新說明轉純文字：去 HTML 標籤、壓縮空白、最多 1500 字
pub fn clean_notes(raw: &str) -> Option<String> {
    let mut out = String::new();
    let mut in_tag = false;
    for c in raw.chars() {
        match c {
            '<' => {
                in_tag = true;
                out.push(' ');
            }
            '>' if in_tag => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    let mut collapsed = String::new();
    let mut prev_space = false;
    for c in out.chars() {
        if c == ' ' || c == '\t' {
            if !prev_space {
                collapsed.push(' ');
            }
            prev_space = true;
        } else {
            collapsed.push(c);
            prev_space = false;
        }
    }
    let t: String = collapsed.trim().chars().take(1500).collect();
    (!t.is_empty()).then_some(t)
}

/// 解析 `GET /repos/<owner>/<repo>/releases/latest` 的回應。草稿與預覽版回傳 `Ok(None)`（等同 `allowPrerelease = false`）
pub fn parse_release(body: &str) -> Result<Option<Release>, String> {
    let j = Json::parse(body).ok_or("無法解析更新資訊")?;
    let tag = j.get("tag_name").and_then(Json::as_str).ok_or("更新資訊缺少版本號")?;
    if j.get("draft").map(Json::truthy).unwrap_or(false) || j.get("prerelease").map(Json::truthy).unwrap_or(false) {
        return Ok(None);
    }
    let assets = j
        .get("assets")
        .map(|a| a.as_arr())
        .unwrap_or(&[])
        .iter()
        .filter_map(|a| {
            Some(Asset {
                name: a.get("name")?.as_str()?.to_string(),
                url: a.get("browser_download_url")?.as_str()?.to_string(),
                size: a.get("size").and_then(Json::as_f64).unwrap_or(0.0) as u64,
                sha256: a.get("digest").and_then(Json::as_str).and_then(parse_digest),
            })
        })
        .collect();
    Ok(Some(Release { version: tag.trim_start_matches(['v', 'V']).to_string(), notes: j.get("body").and_then(Json::as_str).and_then(clean_notes), assets }))
}

/// 只信任這個倉庫的 Release 下載網址
pub fn asset_url_ok(url: &str) -> bool {
    url.starts_with(&format!("https://github.com/{REPO}/releases/download/"))
}

/// 挑這個平台的安裝檔。`os`：`windows` | `macos` | `linux`；`arch`：`x86_64` | `aarch64` 等
pub fn pick_asset<'a>(r: &'a Release, os: &str, arch: &str) -> Option<&'a Asset> {
    let ext = match os {
        "windows" => ".exe",
        "macos" => ".dmg",
        _ => ".appimage",
    };
    let want_arm = arch.contains("aarch64") || arch.contains("arm");
    let mut c: Vec<&Asset> = r.assets.iter().filter(|a| a.name.to_lowercase().ends_with(ext) && asset_url_ok(&a.url)).collect();
    // 偏好：名稱含 setup（安裝程式而非免安裝版）、架構相符
    c.sort_by_key(|a| {
        let n = a.name.to_lowercase();
        let arm = n.contains("arm64") || n.contains("aarch64");
        (!(n.contains("setup") || os != "windows"), arm != want_arm)
    });
    c.into_iter().next()
}

/// 錯誤訊息：只取第一行，最多 160 字
pub fn error_message(e: &str) -> String {
    e.lines().next().unwrap_or("").chars().take(160).collect()
}

// ---------- 狀態機 ----------

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Status {
    pub state: &'static str,
    pub version: Option<String>,
    pub percent: Option<u8>,
    pub message: Option<String>,
    pub notes: Option<String>,
}

impl Status {
    fn of(state: &'static str) -> Self {
        Self { state, ..Default::default() }
    }
}

pub struct Updater {
    pub status: Status,
    manual: bool,
}

impl Updater {
    pub fn new(dev: bool) -> Self {
        let status = if dev { Status { state: "dev", message: Some("開發模式不檢查更新".into()), ..Default::default() } } else { Status::of("idle") };
        Self { status, manual: false }
    }

    pub fn is_dev(&self) -> bool {
        self.status.state == "dev"
    }

    /// 要開始檢查嗎？（開發模式、檢查中、下載中都不開始）
    pub fn begin_check(&mut self, manual: bool) -> bool {
        if self.is_dev() {
            return false;
        }
        self.manual = manual;
        if matches!(self.status.state, "checking" | "downloading") {
            return false;
        }
        self.status = Status::of("checking");
        true
    }

    pub fn check_done(&mut self, current: &str, r: Result<Option<Release>, String>) {
        match r {
            Ok(Some(rel)) if is_newer(current, &rel.version) => self.status = Status { state: "available", version: Some(rel.version), notes: rel.notes, ..Default::default() },
            Ok(_) => self.status = Status::of("none"),
            Err(e) => self.fail(&e),
        }
    }

    /// 只有「發現新版」時才能開始下載
    pub fn begin_download(&mut self) -> bool {
        if self.status.state != "available" {
            return false;
        }
        self.status = Status { state: "downloading", percent: Some(0), version: self.status.version.clone(), notes: self.status.notes.clone(), ..Default::default() };
        true
    }

    pub fn progress(&mut self, done: u64, total: u64) {
        if self.status.state == "downloading" && total > 0 {
            self.status.percent = Some(((done as f64 / total as f64) * 100.0).round().min(100.0) as u8);
        }
    }

    pub fn downloaded(&mut self) {
        self.status = Status { state: "downloaded", version: self.status.version.clone(), notes: self.status.notes.clone(), ..Default::default() };
    }

    /// 背景檢查的錯誤只記錄（回到 idle），手動檢查或下載中才顯示
    pub fn fail(&mut self, e: &str) {
        self.status = if self.manual || self.status.state == "downloading" { Status { state: "error", message: Some(error_message(e)), ..Default::default() } } else { Status::of("idle") };
    }

    pub fn can_install(&self) -> bool {
        self.status.state == "downloaded"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_vectors() {
        assert_eq!(sha256_hex(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(sha256_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"), "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
        // 分段餵（跨區塊邊界）與一次餵結果相同
        let data: Vec<u8> = (0..1000u32).map(|i| (i % 251) as u8).collect();
        let mut s = Sha256::new();
        for c in data.chunks(37) {
            s.update(c);
        }
        assert_eq!(s.finish_hex(), sha256_hex(&data));
        assert_eq!(sha256_hex(&vec![b'a'; 1_000_000]), "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
    }

    #[test]
    fn digests() {
        let h = "a".repeat(64);
        assert_eq!(parse_digest(&format!("sha256:{}", h.to_uppercase())), Some(h));
        assert_eq!(parse_digest("sha256:abc"), None);
        assert_eq!(parse_digest("sha1:".to_string().as_str()), None);
        assert_eq!(parse_digest(&format!("sha256:{}", "g".repeat(64))), None);
    }

    #[test]
    fn version_order() {
        for (a, b, o) in [("0.6.0", "0.6.1", Ordering::Less), ("0.10.0", "0.9.9", Ordering::Greater), ("v1.0.0", "1.0.0", Ordering::Equal), ("1.0", "1.0.0", Ordering::Equal), ("1.0.0-beta.1", "1.0.0", Ordering::Less), ("2.0.0", "1.99.99", Ordering::Greater)] {
            assert_eq!(compare_versions(a, b), o, "{a} vs {b}");
        }
        assert!(is_newer("0.6.0", "v0.7.0"));
        assert!(!is_newer("0.6.0", "0.6.0"));
        assert!(!is_newer("0.6.1", "0.6.0"));
    }

    fn release_json(extra: &str) -> String {
        format!(
            r#"{{"tag_name":"v0.7.0","draft":false,"prerelease":false{extra},"body":"<h2>新增</h2>\r\n- 多視窗   支援\n\n","assets":[
              {{"name":"Flowriter_0.7.0_x64-setup.exe","browser_download_url":"https://github.com/chankaikai/Flowriter/releases/download/v0.7.0/Flowriter_0.7.0_x64-setup.exe","size":1000,"digest":"sha256:{}"}},
              {{"name":"Flowriter_0.7.0_arm64-setup.exe","browser_download_url":"https://github.com/chankaikai/Flowriter/releases/download/v0.7.0/a.exe","size":1}},
              {{"name":"portable.exe","browser_download_url":"https://github.com/chankaikai/Flowriter/releases/download/v0.7.0/p.exe","size":1}},
              {{"name":"evil-setup.exe","browser_download_url":"https://evil.example/evil-setup.exe","size":1}},
              {{"name":"x.dmg","browser_download_url":"https://github.com/chankaikai/Flowriter/releases/download/v0.7.0/x.dmg","size":1}},
              {{"name":"x.AppImage","browser_download_url":"https://github.com/chankaikai/Flowriter/releases/download/v0.7.0/x.AppImage","size":1}},
              {{"nope":1}}]}}"#,
            "b".repeat(64)
        )
    }

    #[test]
    fn parses_release_and_picks_asset() {
        let r = parse_release(&release_json("")).unwrap().unwrap();
        assert_eq!(r.version, "0.7.0");
        assert_eq!(r.notes.as_deref(), Some("新增 \r\n- 多視窗 支援"));
        assert_eq!(r.assets.len(), 6);
        assert_eq!(r.assets[0].sha256.as_deref(), Some("b".repeat(64).as_str()));
        assert_eq!(pick_asset(&r, "windows", "x86_64").unwrap().name, "Flowriter_0.7.0_x64-setup.exe");
        assert_eq!(pick_asset(&r, "windows", "aarch64").unwrap().name, "Flowriter_0.7.0_arm64-setup.exe");
        assert_eq!(pick_asset(&r, "macos", "aarch64").unwrap().name, "x.dmg");
        assert_eq!(pick_asset(&r, "linux", "x86_64").unwrap().name, "x.AppImage");
        assert!(!r.assets.iter().any(|a| a.name == "evil-setup.exe" && asset_url_ok(&a.url)));
        assert_eq!(parse_release(&release_json(r#","prerelease":true"#)).unwrap(), None);
        assert_eq!(parse_release(r#"{"tag_name":"v1","draft":true}"#).unwrap(), None);
        assert!(parse_release("{}").is_err());
        assert!(parse_release("<html>").is_err());
        assert_eq!(clean_notes("  <b> </b> "), None);
        assert_eq!(clean_notes(&"字".repeat(2000)).unwrap().chars().count(), 1500);
    }

    #[test]
    fn happy_path_states() {
        let mut u = Updater::new(false);
        assert!(u.begin_check(true));
        assert_eq!(u.status.state, "checking");
        assert!(!u.begin_check(false), "檢查中不重複開始");
        u.check_done("0.6.0", Ok(parse_release(&release_json("")).unwrap()));
        assert_eq!((u.status.state, u.status.version.as_deref()), ("available", Some("0.7.0")));
        assert!(!u.can_install());
        assert!(u.begin_download());
        assert!(!u.begin_download(), "下載中不重複開始");
        u.progress(50, 200);
        assert_eq!(u.status.percent, Some(25));
        u.progress(300, 200);
        assert_eq!(u.status.percent, Some(100));
        u.downloaded();
        assert!(u.can_install());
        assert_eq!((u.status.state, u.status.version.as_deref()), ("downloaded", Some("0.7.0")));
        assert!(u.status.notes.is_some());
    }

    #[test]
    fn up_to_date_and_errors() {
        let mut u = Updater::new(false);
        u.begin_check(false);
        u.check_done("0.7.0", Ok(parse_release(&release_json("")).unwrap()));
        assert_eq!(u.status.state, "none");
        u.begin_check(false);
        u.check_done("0.6.0", Err("連線失敗\n詳細".into()));
        assert_eq!(u.status.state, "idle", "背景檢查失敗不打擾");
        u.begin_check(true);
        u.check_done("0.6.0", Err("連線失敗\n詳細".into()));
        assert_eq!((u.status.state, u.status.message.as_deref()), ("error", Some("連線失敗")));
        // 手動檢查失敗後，錯誤狀態可以重新檢查
        assert!(u.begin_check(false));
        u.check_done("0.6.0", Ok(parse_release(&release_json("")).unwrap()));
        u.begin_download();
        u.fail("下載中斷");
        assert_eq!(u.status.state, "error", "下載中失敗一定顯示");
        assert!(!u.can_install());
        assert_eq!(error_message(&"x".repeat(300)).len(), 160);
    }

    #[test]
    fn dev_mode_never_checks() {
        let mut u = Updater::new(true);
        assert!(!u.begin_check(true));
        assert!(!u.begin_download());
        assert_eq!((u.status.state, u.status.message.as_deref()), ("dev", Some("開發模式不檢查更新")));
    }
}
