//! 圖床上傳與語音轉文字：只做「決定怎麼送」與「怎麼解讀回應」，HTTP 由外殼負責。
//! 對應 `src/shared/imageHost.ts` 與 `imagehost:upload`／`voice:transcribe`。

use crate::jsonv::Json;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostKind {
    Local,
    PicGo,
    Custom,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImageHostCfg {
    pub kind: HostKind,
    pub picgo_url: String,
    pub custom_url: String,
    pub custom_field: String,
    pub custom_headers: String,
    pub custom_path: String,
}

fn cap(s: &str) -> String {
    s.chars().take(2000).collect()
}

/// 把前端傳來的任意 JSON 整理成設定（缺的欄位用預設，字串截到 2000 字）
pub fn normalize_host(raw: &Json) -> ImageHostCfg {
    let st = |k: &str, d: &str| raw.get(k).and_then(Json::as_str).map(cap).unwrap_or_else(|| d.to_string());
    let field = st("customField", "file");
    ImageHostCfg {
        kind: match raw.get("kind").and_then(Json::as_str) {
            Some("picgo") => HostKind::PicGo,
            Some("custom") => HostKind::Custom,
            _ => HostKind::Local,
        },
        picgo_url: st("picgoUrl", "http://127.0.0.1:36677/upload"),
        custom_url: st("customUrl", ""),
        custom_field: if field.is_empty() { "file".into() } else { field },
        custom_headers: st("customHeaders", ""),
        custom_path: st("customPath", "data.url"),
    }
}

/// /^https?:\/\/[^\s]+$/i（先去頭尾空白）
pub fn is_http_url(u: &str) -> bool {
    let t = u.trim();
    let lower = t.to_ascii_lowercase();
    let rest = lower.strip_prefix("https://").or_else(|| lower.strip_prefix("http://"));
    matches!(rest, Some(r) if !r.is_empty() && !r.chars().any(char::is_whitespace))
}

/// 「Name: value」逐行解析；格式不對的行略過，名稱只允許字母、數字與連字號
pub fn parse_headers(text: &str) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = Vec::new();
    for line in text.lines() {
        let Some((name, value)) = line.split_once(':') else { continue };
        let name = name.trim();
        let value = value.trim();
        if name.is_empty() || value.is_empty() || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
            continue;
        }
        match out.iter_mut().find(|(k, _)| k == name) {
            Some(slot) => slot.1 = value.to_string(),
            None => out.push((name.to_string(), value.to_string())),
        }
    }
    out
}

/// 以 a.b.0.c 路徑取 JSON 值
pub fn get_by_path<'a>(j: &'a Json, path: &str) -> Option<&'a Json> {
    let mut cur = j;
    for part in path.split('.').filter(|p| !p.is_empty()) {
        cur = match cur {
            Json::Obj(_) => cur.get(part)?,
            Json::Arr(v) => v.get(part.parse::<usize>().ok()?)?,
            _ => return None,
        };
    }
    Some(cur)
}

/// 從自訂圖床的回應取網址：整段文字就是網址、或照路徑取
pub fn pick_url(body: &str, path: &str) -> Option<String> {
    let t = body.trim();
    if is_http_url(t) {
        return Some(t.to_string());
    }
    let j = Json::parse(t)?;
    let v = if path.is_empty() { None } else { get_by_path(&j, path) };
    v.and_then(Json::as_str).filter(|s| is_http_url(s)).map(str::to_string)
}

/// 上傳用的檔名：取最後一段，空白與特殊字元換成 `-`
pub fn upload_name(name: &str) -> String {
    let base = std::path::Path::new(if name.is_empty() { "image.png" } else { name }).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut out = String::new();
    let mut in_run = false;
    for c in base.chars() {
        if "\\/:*?\"<>|".contains(c) || c.is_whitespace() {
            if !in_run {
                out.push('-');
            }
            in_run = true;
        } else {
            out.push(c);
            in_run = false;
        }
    }
    if out.is_empty() { "image.png".into() } else { out }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UploadPlan {
    /// 先把圖寫成暫存檔，再把檔案路徑送給 PicGo
    PicGo { url: String },
    Custom { url: String, field: String, headers: Vec<(String, String)> },
}

pub fn upload_plan(cfg: &ImageHostCfg) -> Result<UploadPlan, String> {
    match cfg.kind {
        HostKind::PicGo if is_http_url(&cfg.picgo_url) => Ok(UploadPlan::PicGo { url: cfg.picgo_url.clone() }),
        HostKind::PicGo => Err("PicGo 網址不正確".into()),
        HostKind::Custom if is_http_url(&cfg.custom_url) => Ok(UploadPlan::Custom { url: cfg.custom_url.clone(), field: cfg.custom_field.clone(), headers: parse_headers(&cfg.custom_headers) }),
        HostKind::Custom => Err("上傳網址不正確".into()),
        HostKind::Local => Err("未啟用圖床".into()),
    }
}

/// PicGo 要送的 JSON：`{"list":["<暫存檔路徑>"]}`
pub fn picgo_body(tmp_path: &str) -> String {
    crate::jsonv::obj([("list", Json::Arr(vec![crate::jsonv::s(tmp_path)]))]).stringify()
}

pub fn picgo_result(status: u16, raw: &str) -> Result<String, String> {
    let j = Json::parse(raw).unwrap_or(Json::Obj(vec![]));
    let url = j.get("result").and_then(|r| r.at(0)).and_then(Json::as_str);
    if j.get("success").map(Json::truthy).unwrap_or(false) {
        if let Some(u) = url.filter(|u| is_http_url(u)) {
            return Ok(u.to_string());
        }
    }
    let msg = j.get("message").filter(|m| m.truthy()).map(Json::js_string).unwrap_or_else(|| format!("PicGo 回應 {status}"));
    Err(msg.chars().take(160).collect())
}

pub fn custom_result(status: u16, raw: &str, path: &str) -> Result<String, String> {
    let ok = (200..300).contains(&status);
    match pick_url(raw, path) {
        Some(u) if ok => Ok(u),
        _ if ok => Err("回應裡找不到圖片網址（檢查「網址路徑」）".into()),
        _ => Err(format!("伺服器回應 {status}")),
    }
}

// ---------------------------------------------------------------- 語音轉文字

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TranscribePlan {
    pub url: String,
    pub model: String,
}

/// 送到使用者自己設定的 OpenAI 相容「/audio/transcriptions」服務
pub fn transcribe_plan(base_url: Option<&str>, model: Option<&str>) -> Result<TranscribePlan, String> {
    let base = base_url.unwrap_or("");
    let lower = base.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err("請先在設定裡配置支援語音轉文字的服務網址".into());
    }
    let model: String = model.unwrap_or("").trim().chars().take(120).collect();
    if model.is_empty() {
        return Err("請先填語音轉文字的模型名稱".into());
    }
    let mut url = base.trim().trim_end_matches('/').to_string();
    if !url.to_ascii_lowercase().ends_with("/audio/transcriptions") {
        url.push_str("/audio/transcriptions");
    }
    Ok(TranscribePlan { url, model })
}

pub fn parse_transcribe(status: u16, raw: &str) -> Result<String, String> {
    if !(200..300).contains(&status) {
        return Err(format!("服務回應 {status}：{}", raw.chars().take(160).collect::<String>()));
    }
    let text = match Json::parse(raw) {
        Some(j) => j.get("text").map(Json::js_string).unwrap_or_default(),
        None => raw.to_string(),
    };
    let text = text.trim();
    if text.is_empty() { Err("沒有辨識出文字".into()) } else { Ok(text.chars().take(20000).collect()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls_and_headers() {
        assert!(is_http_url(" https://a.b/c "));
        assert!(is_http_url("HTTP://x"));
        for bad in ["ftp://a", "https://", "https://a b", "a.b", ""] {
            assert!(!is_http_url(bad), "{bad}");
        }
        assert_eq!(parse_headers("Authorization: Bearer x\r\n bad line\n: no\nX-Key:  v  \nX-Key: w\nBad Name: 1"), vec![("Authorization".to_string(), "Bearer x".to_string()), ("X-Key".into(), "w".into())]);
    }

    #[test]
    fn picks_urls() {
        assert_eq!(pick_url("https://i.com/a.png\n", "data.url").unwrap(), "https://i.com/a.png");
        assert_eq!(pick_url(r#"{"data":{"url":"https://i.com/b.png"}}"#, "data.url").unwrap(), "https://i.com/b.png");
        assert_eq!(pick_url(r#"{"files":[{"u":"https://i.com/c.png"}]}"#, "files.0.u").unwrap(), "https://i.com/c.png");
        assert!(pick_url(r#"{"data":{"url":"nope"}}"#, "data.url").is_none());
        assert!(pick_url(r#"{"data":{"url":"https://i.com/d"}}"#, "").is_none());
        assert!(pick_url("<html>", "data.url").is_none());
    }

    #[test]
    fn normalizes_cfg_and_names() {
        let c = normalize_host(&Json::parse(r#"{"kind":"custom","customUrl":"https://u/up","customField":"","customHeaders":"A: b"}"#).unwrap());
        assert_eq!((c.kind, c.custom_field.as_str(), c.picgo_url.as_str(), c.custom_path.as_str()), (HostKind::Custom, "file", "http://127.0.0.1:36677/upload", "data.url"));
        assert_eq!(normalize_host(&Json::Null).kind, HostKind::Local);
        assert_eq!(upload_name("C:/x/my  pic?.png"), "my-pic-.png");
        assert_eq!(upload_name(""), "image.png");
        assert_eq!(upload_name("a/b/c d.png"), "c-d.png");
    }

    #[test]
    fn plans_and_results() {
        let mut c = normalize_host(&Json::Null);
        assert_eq!(upload_plan(&c).unwrap_err(), "未啟用圖床");
        c.kind = HostKind::PicGo;
        c.picgo_url = "nope".into();
        assert_eq!(upload_plan(&c).unwrap_err(), "PicGo 網址不正確");
        c.picgo_url = "http://127.0.0.1:36677/upload".into();
        assert!(matches!(upload_plan(&c).unwrap(), UploadPlan::PicGo { .. }));
        assert_eq!(picgo_body("/tmp/a b.png"), r#"{"list":["/tmp/a b.png"]}"#);
        assert_eq!(picgo_result(200, r#"{"success":true,"result":["https://i.com/p.png"]}"#).unwrap(), "https://i.com/p.png");
        assert_eq!(picgo_result(200, r#"{"success":false,"message":"auth fail"}"#).unwrap_err(), "auth fail");
        assert_eq!(picgo_result(500, "oops").unwrap_err(), "PicGo 回應 500");
        c.kind = HostKind::Custom;
        assert_eq!(upload_plan(&c).unwrap_err(), "上傳網址不正確");
        assert_eq!(custom_result(200, r#"{"data":{"url":"https://i.com/z.png"}}"#, "data.url").unwrap(), "https://i.com/z.png");
        assert_eq!(custom_result(200, "{}", "data.url").unwrap_err(), "回應裡找不到圖片網址（檢查「網址路徑」）");
        assert_eq!(custom_result(403, "{}", "data.url").unwrap_err(), "伺服器回應 403");
    }

    #[test]
    fn transcribe() {
        assert_eq!(transcribe_plan(Some("ftp://x"), Some("m")).unwrap_err(), "請先在設定裡配置支援語音轉文字的服務網址");
        assert_eq!(transcribe_plan(Some("https://a.com/v1"), Some("  ")).unwrap_err(), "請先填語音轉文字的模型名稱");
        assert_eq!(transcribe_plan(Some("https://a.com/v1/"), Some("whisper-1")).unwrap(), TranscribePlan { url: "https://a.com/v1/audio/transcriptions".into(), model: "whisper-1".into() });
        assert_eq!(transcribe_plan(Some("https://a.com/audio/transcriptions"), Some("m")).unwrap().url, "https://a.com/audio/transcriptions");
        assert_eq!(parse_transcribe(200, r#"{"text":" 你好 "}"#).unwrap(), "你好");
        assert_eq!(parse_transcribe(200, "純文字結果").unwrap(), "純文字結果");
        assert_eq!(parse_transcribe(200, "{}").unwrap_err(), "沒有辨識出文字");
        assert_eq!(parse_transcribe(401, "denied").unwrap_err(), "服務回應 401：denied");
    }
}
