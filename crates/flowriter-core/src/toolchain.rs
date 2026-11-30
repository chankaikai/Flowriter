//! 便攜工具包（編譯器／解釋器）：下載清單的解析與驗證、語言對應、安裝順序（純邏輯，不碰網路與檔案）。
//! 工具包由倉庫的 `toolchains` 工作流程打包成 GitHub Release（tag：`toolchains`），目前只有 Windows x64。

use crate::jsonv::Json;
use crate::update::REPO;

pub const TAG: &str = "toolchains";

pub struct Known {
    pub id: &'static str,
    pub name: &'static str,
    /// 負責哪些語言（與 native.ts 的語言 id 對應）
    pub langs: &'static [&'static str],
    /// 解壓到 `<工具資料夾>/<id>/` 之後，主程式檔案的相對路徑
    pub exe: &'static str,
    /// 一起需要的其他工具（例如 Rust 用 Zig 當連結器）
    pub requires: &'static [&'static str],
}

pub const KNOWN: &[Known] = &[
    Known { id: "zig", name: "C／C++（Zig 內建 clang）", langs: &["c", "cpp"], exe: "zig.exe", requires: &[] },
    Known { id: "go", name: "Go", langs: &["go"], exe: "bin/go.exe", requires: &[] },
    Known { id: "java", name: "Java（JDK）", langs: &["java"], exe: "bin/java.exe", requires: &[] },
    Known { id: "rust", name: "Rust", langs: &["rust"], exe: "bin/rustc.exe", requires: &["zig"] },
    Known { id: "ruby", name: "Ruby", langs: &["ruby"], exe: "bin/ruby.exe", requires: &[] },
    Known { id: "php", name: "PHP", langs: &["php"], exe: "php.exe", requires: &[] },
    Known { id: "perl", name: "Perl", langs: &["perl"], exe: "perl/bin/perl.exe", requires: &[] },
    Known { id: "lua", name: "Lua", langs: &["lua"], exe: "lua.exe", requires: &[] },
];

pub fn known(id: &str) -> Option<&'static Known> {
    KNOWN.iter().find(|k| k.id == id)
}

pub fn for_lang(lang: &str) -> Option<&'static Known> {
    KNOWN.iter().find(|k| k.langs.contains(&lang))
}

/// 目前平台能不能用便攜版
pub fn supported(os: &str, arch: &str) -> bool {
    os == "windows" && arch == "x86_64"
}

pub fn manifest_url() -> String {
    format!("https://github.com/{REPO}/releases/download/{TAG}/toolchains.json")
}

pub fn releases_page() -> String {
    format!("https://github.com/{REPO}/releases/tag/{TAG}")
}

pub fn file_url(file: &str) -> String {
    format!("https://github.com/{REPO}/releases/download/{TAG}/{file}")
}

#[derive(Debug, Clone, PartialEq)]
pub struct Tool {
    pub id: String,
    pub version: String,
    pub file: String,
    /// 小寫十六進位
    pub sha256: String,
    pub size: u64,
}

fn file_ok(f: &str) -> bool {
    !f.is_empty() && f.ends_with(".zip") && f.len() < 120 && f.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-+".contains(&b)) && !f.contains("..")
}

/// 解析 `toolchains.json`：`{"version":1,"tools":[{"id","version","file","sha256","size"}]}`。
/// 只收認得的 id、檔名安全、校驗碼格式正確的項目；其餘略過。
pub fn parse_manifest(body: &str) -> Result<Vec<Tool>, String> {
    let j = Json::parse(body).ok_or("無法解析工具包清單")?;
    let mut out = Vec::new();
    for t in j.get("tools").map(|t| t.as_arr()).unwrap_or(&[]) {
        let g = |k: &str| t.get(k).and_then(Json::as_str).unwrap_or("");
        let (id, file, sha) = (g("id"), g("file"), g("sha256").to_lowercase());
        if known(id).is_none() || !file_ok(file) || sha.len() != 64 || !sha.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        let size = match t.get("size") {
            Some(Json::Num(n)) if *n >= 0.0 => *n as u64,
            _ => 0,
        };
        out.push(Tool { id: id.to_string(), version: g("version").chars().take(40).collect(), file: file.to_string(), sha256: sha, size });
    }
    if out.is_empty() {
        return Err("清單裡沒有可用的工具包".into());
    }
    Ok(out)
}

/// 安裝某個工具需要依序安裝的 id（相依的在前，自己在最後；不重複）
pub fn install_order(id: &str) -> Vec<&'static str> {
    fn go(id: &str, out: &mut Vec<&'static str>, depth: u8) {
        let Some(k) = known(id) else { return };
        if depth > 4 || out.contains(&k.id) {
            return;
        }
        for r in k.requires {
            go(r, out, depth + 1);
        }
        out.push(k.id);
    }
    let mut v = Vec::new();
    go(id, &mut v, 0);
    v
}

#[cfg(test)]
mod tests {
    use super::*;
    const H: &str = "0123456789ABCDEF0123456789abcdef0123456789abcdef0123456789abcdef";

    #[test]
    fn manifest_filters_bad_entries() {
        let body = format!(
            r#"{{"version":1,"tools":[
            {{"id":"go","version":"1.25.1","file":"go-win-x64.zip","sha256":"{H}","size":78000000}},
            {{"id":"evil","version":"1","file":"x.zip","sha256":"{H}"}},
            {{"id":"lua","version":"5.4.7","file":"../lua.zip","sha256":"{H}"}},
            {{"id":"php","version":"8.4","file":"php.zip","sha256":"abc"}},
            {{"id":"zig","version":"0.13.0","file":"zig-win-x64.zip","sha256":"{H}"}}]}}"#
        );
        let t = parse_manifest(&body).unwrap();
        assert_eq!(t.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), ["go", "zig"]);
        assert_eq!(t[0].sha256, H.to_lowercase());
        assert_eq!(t[0].size, 78000000);
        assert!(parse_manifest("{}").is_err());
        assert!(parse_manifest("nope").is_err());
    }

    #[test]
    fn order_and_mapping() {
        assert_eq!(install_order("rust"), ["zig", "rust"]);
        assert_eq!(install_order("go"), ["go"]);
        assert!(install_order("nope").is_empty());
        assert_eq!(for_lang("cpp").unwrap().id, "zig");
        assert_eq!(for_lang("rust").unwrap().exe, "bin/rustc.exe");
        assert!(for_lang("python").is_none());
        assert!(supported("windows", "x86_64"));
        assert!(!supported("linux", "x86_64"));
    }

    #[test]
    fn urls_point_at_repo_release() {
        assert!(manifest_url().starts_with("https://github.com/chankaikai/"));
        assert!(file_url("a.zip").ends_with("/releases/download/toolchains/a.zip"));
    }
}
