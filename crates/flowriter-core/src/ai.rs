//! AI 改寫／餘額／連線測試：只做「組請求」與「解析回應」，不碰網路（HTTP 由外殼負責），所以能用假回應完整測試。
//! 行為與 `src/main/index.ts` 的 callAi／ai:balance／ai:test 逐條對應，錯誤訊息文字也相同。

use crate::json;
use crate::jsonv::{n, obj, s, Json};
use crate::url::{self, BalanceKind};

pub const AI_SYSTEM: &str = "你是嚴謹的文字編輯。依指示處理使用者提供的 Markdown 片段，保留原有的 Markdown 語法與連結，只輸出處理後的正文，不要任何解釋、前言或程式碼圍欄。";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Anthropic,
    OpenAi,
}

#[derive(Debug, Clone)]
pub struct AiReq {
    pub kind: Kind,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub instruction: String,
    pub text: String,
    pub max_tokens: Option<f64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct HttpReq {
    pub method: &'static str,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
    pub timeout_secs: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Usage {
    pub input: i64,
    pub output: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum AiOut {
    Ok { text: String, usage: Option<Usage> },
    Err { error: String, reasoning: bool },
}

fn err(e: impl Into<String>) -> AiOut {
    AiOut::Err { error: e.into(), reasoning: false }
}

/// 回覆上限：預設 4096，夾在 256～32768
pub fn clamp_max_tokens(v: Option<f64>) -> u32 {
    let x = v.filter(|x| x.is_finite() && *x != 0.0).map(f64::floor).unwrap_or(4096.0);
    x.clamp(256.0, 32768.0) as u32
}

/// 組出請求網址：容忍結尾斜線，也容忍使用者貼成完整的 /chat/completions 或 /v1/messages
pub fn ai_url(kind: Kind, base: &str) -> String {
    let b = base.trim().trim_end_matches('/');
    match kind {
        Kind::Anthropic => {
            if b.ends_with("/v1/messages") {
                b.to_string()
            } else if b.ends_with("/v1") {
                format!("{b}/messages")
            } else {
                format!("{b}/v1/messages")
            }
        }
        Kind::OpenAi => {
            if b.ends_with("/chat/completions") { b.to_string() } else { format!("{b}/chat/completions") }
        }
    }
}

fn snippet(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(200).collect()
}

/// 錯誤訊息裡用來指出「打到哪裡」的 host+path
pub fn where_of(u: &str) -> String {
    url::parse(u).map(|x| format!("{}{}", x.host, x.pathname)).unwrap_or_else(|| u.to_string())
}

/// 組出 POST 請求；欄位沒填回傳 Err（訊息直接給使用者看）
pub fn build_request(r: &AiReq, max_tokens: u32, timeout_secs: u64) -> Result<HttpReq, String> {
    if r.base_url.trim().is_empty() {
        return Err("還沒有填服務網址（Base URL）".into());
    }
    if r.model.trim().is_empty() {
        return Err("還沒有填模型名稱".into());
    }
    let user = if r.text.is_empty() { r.instruction.clone() } else { format!("{}\n\n---\n{}", r.instruction, r.text) };
    let url = ai_url(r.kind, &r.base_url);
    let (headers, body) = match r.kind {
        Kind::Anthropic => (
            vec![("content-type".into(), "application/json".into()), ("x-api-key".into(), r.api_key.clone()), ("anthropic-version".into(), "2023-06-01".into())],
            obj([
                ("model", s(&r.model)),
                ("max_tokens", n(max_tokens as f64)),
                ("system", s(AI_SYSTEM)),
                ("messages", Json::Arr(vec![obj([("role", s("user")), ("content", s(&user))])])),
            ]),
        ),
        Kind::OpenAi => {
            let mut h = vec![("content-type".to_string(), "application/json".to_string())];
            if !r.api_key.is_empty() {
                h.push(("authorization".into(), format!("Bearer {}", r.api_key)));
            }
            let mut b = obj([
                ("model", s(&r.model)),
                ("temperature", n(0.3)),
                ("max_tokens", n(max_tokens as f64)),
                ("messages", Json::Arr(vec![obj([("role", s("system")), ("content", s(AI_SYSTEM))]), obj([("role", s("user")), ("content", s(&user))])])),
            ]);
            // 通義千問的開源 Qwen3 系列在非串流請求下必須關閉思考模式
            if r.base_url.to_ascii_lowercase().contains("dashscope") {
                if let Json::Obj(kv) = &mut b {
                    kv.push(("enable_thinking".into(), Json::Bool(false)));
                }
            }
            (h, b)
        }
    };
    Ok(HttpReq { method: "POST", url, headers, body: Some(body.stringify()), timeout_secs })
}

/// 把網路層的失敗轉成給使用者看的文字
pub fn net_error(url: &str, timed_out: bool, message: &str, timeout_secs: u64) -> String {
    if timed_out { format!("請求逾時（{timeout_secs} 秒）") } else { format!("網路錯誤：{message}（{}）", where_of(url)) }
}

/// 去掉推理模型包在 <think>…</think> 裡的思考過程
pub fn strip_think(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(a) = rest.find("<think>") {
        match rest[a..].find("</think>") {
            Some(b) => {
                out.push_str(&rest[..a]);
                rest = &rest[a + b + "</think>".len()..];
            }
            None => break,
        }
    }
    out.push_str(rest);
    out.trim().to_string()
}

pub fn parse_response(r: &AiReq, url: &str, status: u16, raw: &str) -> AiOut {
    let where_ = where_of(url);
    let j = Json::parse(raw).filter(Json::is_obj);
    let ok = (200..300).contains(&status);
    let Some(j) = j.filter(|_| ok) else {
        let parsed = Json::parse(raw).filter(Json::is_obj);
        let msg = parsed.as_ref().and_then(|j| {
            let e = j.get("error");
            let pick = |v: Option<&Json>| v.filter(|x| x.truthy()).map(|x| x.js_string());
            match e {
                Some(Json::Str(t)) if !t.is_empty() => Some(t.clone()),
                _ => pick(e.and_then(|e| e.get("message"))).or_else(|| pick(j.get("message"))).or_else(|| pick(j.get("header").and_then(|h| h.get("message")))),
            }
        });
        let hint = match status {
            404 => "（網址或路徑不對：確認 Base URL 與服務商文件一致）",
            401 | 403 => "（金鑰無效或沒有權限）",
            429 => "（請求太頻繁或額度用完）",
            _ => "",
        };
        let tail = match (&msg, &parsed) {
            (Some(m), _) => format!(" — {m}"),
            (None, None) => format!(" — 回應不是 JSON：{}", snippet(raw)),
            (None, Some(_)) => String::new(),
        };
        return err(format!("{status} {where_}{hint}{tail}"));
    };
    // 部分服務用 HTTP 200 + code != 0 回報錯誤（例如訊飛的 header.code）
    if let Some(code) = j.get("code").and_then(Json::as_f64) {
        if code != 0.0 {
            let m = j.get("message").filter(|x| x.truthy()).map(|x| x.js_string()).unwrap_or_else(|| format!("錯誤碼 {}", json::num(code)));
            return err(format!("{where_} — {m}"));
        }
    }
    let text = match r.kind {
        Kind::Anthropic => j.get("content").map(|c| c.as_arr().iter().filter(|b| b.get("type").and_then(Json::as_str) == Some("text")).filter_map(|b| b.get("text").and_then(Json::as_str)).collect::<String>()).unwrap_or_default(),
        Kind::OpenAi => j.get("choices").and_then(|c| c.at(0)).and_then(|c| c.get("message")).and_then(|m| m.get("content")).and_then(Json::as_str).unwrap_or("").to_string(),
    };
    let text = strip_think(&text);
    let usage = j.get("usage").filter(|u| u.truthy()).map(|u| {
        let num = |keys: [&str; 2]| keys.iter().find_map(|k| u.get(k).and_then(Json::as_f64)).unwrap_or(0.0) as i64;
        Usage { input: num(["prompt_tokens", "input_tokens"]), output: num(["completion_tokens", "output_tokens"]) }
    });
    if !text.is_empty() {
        return AiOut::Ok { text, usage };
    }
    // 推理模型把額度全花在思考上（content 空、reasoning_content 有字、finish_reason=length）
    let ch = j.get("choices").and_then(|c| c.at(0));
    let reasoning = ch.and_then(|c| c.get("message")).and_then(|m| m.get("reasoning_content")).map(Json::truthy).unwrap_or(false) || ch.and_then(|c| c.get("finish_reason")).and_then(Json::as_str) == Some("length");
    if reasoning {
        return AiOut::Err { error: format!("{where_} — 模型把回覆額度都用在思考上，沒有輸出正文。請換成非推理（non-thinking）的模型，或關閉該模型的思考模式。"), reasoning: true };
    }
    err(format!("{where_} — 模型沒有回傳內容：{}", snippet(raw)))
}

/// `ai:test` 的結果
#[derive(Debug, Clone, PartialEq)]
pub enum TestResult {
    Ok { reply: String, ms: u64 },
    Failed { error: String, ms: u64 },
}

/// 連線測試只要確認網址、金鑰、模型能通：回覆上限 32 token、逾時 20 秒
pub fn test_request(r: &AiReq) -> Result<HttpReq, String> {
    build_request(&AiReq { instruction: "回覆 OK".into(), text: String::new(), ..r.clone() }, 32, 20)
}

pub fn test_result(out: AiOut, ms: u64) -> TestResult {
    match out {
        // 推理模型能連上、也有回應，只是正文被思考吃掉：連線本身算成功，但要提醒
        AiOut::Err { reasoning: true, .. } => TestResult::Ok { reply: "（這是推理模型，思考過程很長；改寫時建議換非推理版本）".into(), ms },
        AiOut::Err { error, .. } => TestResult::Failed { error, ms },
        AiOut::Ok { text, .. } => TestResult::Ok { reply: text.chars().take(40).collect(), ms },
    }
}

// ---------------------------------------------------------------- 餘額查詢

#[derive(Debug, Clone, PartialEq)]
pub enum BalanceReq {
    Unsupported,
    Error(String),
    Request(BalanceKind, HttpReq),
}

pub fn balance_request(base_url: &str, api_key: &str) -> BalanceReq {
    let Some(kind) = url::balance_kind(base_url) else { return BalanceReq::Unsupported };
    if api_key.is_empty() {
        return BalanceReq::Error("請先填入 API 金鑰".into());
    }
    let origin = url::parse(base_url).map(|u| u.origin()).unwrap_or_default();
    let u = match kind {
        BalanceKind::DeepSeek => "https://api.deepseek.com/user/balance".to_string(),
        BalanceKind::Moonshot => format!("{origin}/v1/users/me/balance"),
        BalanceKind::SiliconFlow => format!("{origin}/v1/user/info"),
        BalanceKind::OpenRouter => "https://openrouter.ai/api/v1/credits".to_string(),
    };
    BalanceReq::Request(kind, HttpReq { method: "GET", url: u, headers: vec![("authorization".into(), format!("Bearer {api_key}"))], body: None, timeout_secs: 15 })
}

pub fn parse_balance(kind: BalanceKind, url_: &str, status: u16, raw: &str) -> Result<Vec<String>, String> {
    let j = Json::parse(raw).filter(Json::is_obj);
    let Some(j) = j.filter(|_| (200..300).contains(&status)) else {
        let host = url::parse(url_).map(|u| u.host).unwrap_or_default();
        return Err(format!("{status} {host} — {}", raw.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(160).collect::<String>()));
    };
    let f = |o: &Json, k: &str| o.get(k).map(Json::js_string).unwrap_or_else(|| "undefined".into());
    let mut lines = Vec::new();
    let empty = Json::Obj(vec![]);
    match kind {
        BalanceKind::DeepSeek => {
            for b in j.get("balance_infos").map(Json::as_arr).unwrap_or(&[]) {
                lines.push(format!("{} 餘額 {}（儲值 {}，贈送 {}）", f(b, "currency"), f(b, "total_balance"), f(b, "topped_up_balance"), f(b, "granted_balance")));
            }
            if matches!(j.get("is_available"), Some(Json::Bool(false))) {
                lines.push("目前餘額不足，無法呼叫".into());
            }
        }
        BalanceKind::Moonshot => {
            let d = j.get("data").unwrap_or(&empty);
            lines.push(format!("可用餘額 {}（現金 {}，代金券 {}）", f(d, "available_balance"), f(d, "cash_balance"), f(d, "voucher_balance")));
        }
        BalanceKind::SiliconFlow => {
            let d = j.get("data").unwrap_or(&empty);
            lines.push(format!("總餘額 {}（贈送 {}，儲值 {}）", f(d, "totalBalance"), f(d, "balance"), f(d, "chargeBalance")));
        }
        BalanceKind::OpenRouter => {
            let d = j.get("data").unwrap_or(&empty);
            let num = |k: &str| d.get(k).map(|v| v.js_string().parse::<f64>().unwrap_or(f64::NAN)).unwrap_or(f64::NAN);
            let (total, used) = (num("total_credits"), num("total_usage"));
            let left = ((total - used) * 10000.0).round() / 10000.0;
            lines.push(format!("已購點數 {}，已用 {}，剩餘 {}（美元）", json::num(total), json::num(used), json::num(left)));
        }
    }
    if lines.is_empty() { Err("服務沒有回傳餘額資料".into()) } else { Ok(lines) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(kind: Kind) -> AiReq {
        AiReq { kind, base_url: "https://api.example.com/v1/".into(), api_key: "sk-1".into(), model: "m1".into(), instruction: "潤色".into(), text: "原文".into(), max_tokens: None }
    }

    #[test]
    fn urls_are_forgiving() {
        assert_eq!(ai_url(Kind::OpenAi, "https://a.com/v1/"), "https://a.com/v1/chat/completions");
        assert_eq!(ai_url(Kind::OpenAi, "https://a.com/v1/chat/completions"), "https://a.com/v1/chat/completions");
        assert_eq!(ai_url(Kind::Anthropic, "https://a.com"), "https://a.com/v1/messages");
        assert_eq!(ai_url(Kind::Anthropic, "https://a.com/v1"), "https://a.com/v1/messages");
        assert_eq!(ai_url(Kind::Anthropic, "https://a.com/v1/messages"), "https://a.com/v1/messages");
        assert_eq!(clamp_max_tokens(None), 4096);
        assert_eq!(clamp_max_tokens(Some(10.0)), 256);
        assert_eq!(clamp_max_tokens(Some(99999.0)), 32768);
        assert_eq!(clamp_max_tokens(Some(1000.7)), 1000);
    }

    #[test]
    fn builds_requests() {
        let r = build_request(&req(Kind::OpenAi), 4096, 120).unwrap();
        assert_eq!(r.url, "https://api.example.com/v1/chat/completions");
        assert!(r.headers.contains(&("authorization".into(), "Bearer sk-1".into())));
        let body = Json::parse(r.body.as_deref().unwrap()).unwrap();
        assert_eq!(body.get("messages").unwrap().at(1).unwrap().get("content").unwrap().as_str(), Some("潤色\n\n---\n原文"));
        assert!(body.get("enable_thinking").is_none());
        let mut d = req(Kind::OpenAi);
        d.base_url = "https://dashscope.aliyuncs.com/compatible-mode/v1".into();
        assert_eq!(Json::parse(build_request(&d, 100, 5).unwrap().body.as_deref().unwrap()).unwrap().get("enable_thinking"), Some(&Json::Bool(false)));
        let a = build_request(&req(Kind::Anthropic), 4096, 120).unwrap();
        assert!(a.headers.contains(&("x-api-key".into(), "sk-1".into())));
        assert!(a.headers.contains(&("anthropic-version".into(), "2023-06-01".into())));
        let mut empty = req(Kind::OpenAi);
        empty.text.clear();
        assert_eq!(Json::parse(build_request(&empty, 1, 1).unwrap().body.as_deref().unwrap()).unwrap().get("messages").unwrap().at(1).unwrap().get("content").unwrap().as_str(), Some("潤色"));
        empty.base_url = "  ".into();
        assert_eq!(build_request(&empty, 1, 1).unwrap_err(), "還沒有填服務網址（Base URL）");
        empty.base_url = "x".into();
        empty.model.clear();
        assert_eq!(build_request(&empty, 1, 1).unwrap_err(), "還沒有填模型名稱");
    }

    #[test]
    fn parses_success_variants() {
        let u = "https://api.example.com/v1/chat/completions";
        let ok = r#"{"choices":[{"message":{"content":"<think>想一想</think>\n結果"}}],"usage":{"prompt_tokens":10,"completion_tokens":3}}"#;
        assert_eq!(parse_response(&req(Kind::OpenAi), u, 200, ok), AiOut::Ok { text: "結果".into(), usage: Some(Usage { input: 10, output: 3 }) });
        let an = r#"{"content":[{"type":"text","text":"甲"},{"type":"tool_use"},{"type":"text","text":"乙"}],"usage":{"input_tokens":5,"output_tokens":7}}"#;
        assert_eq!(parse_response(&req(Kind::Anthropic), u, 200, an), AiOut::Ok { text: "甲乙".into(), usage: Some(Usage { input: 5, output: 7 }) });
        assert_eq!(strip_think("a<think>x</think>b<think>y</think>c"), "abc");
        assert_eq!(strip_think("a<think>未結束"), "a<think>未結束");
    }

    #[test]
    fn parses_errors_like_electron() {
        let u = "https://api.example.com/v1/chat/completions";
        let r = req(Kind::OpenAi);
        let e = |st, raw: &str| match parse_response(&r, u, st, raw) {
            AiOut::Err { error, .. } => error,
            o => panic!("{o:?}"),
        };
        assert_eq!(e(401, r#"{"error":{"message":"bad key"}}"#), "401 api.example.com/v1/chat/completions（金鑰無效或沒有權限） — bad key");
        assert_eq!(e(404, r#"{"error":"nope"}"#), "404 api.example.com/v1/chat/completions（網址或路徑不對：確認 Base URL 與服務商文件一致） — nope");
        assert_eq!(e(502, "<html>\n bad  gateway </html>"), "502 api.example.com/v1/chat/completions — 回應不是 JSON：<html> bad gateway </html>");
        assert_eq!(e(500, r#"{"x":1}"#), "500 api.example.com/v1/chat/completions");
        assert_eq!(e(429, r#"{"header":{"message":"slow"}}"#), "429 api.example.com/v1/chat/completions（請求太頻繁或額度用完） — slow");
        assert_eq!(e(200, r#"{"code":10007,"message":"額度不足"}"#), "api.example.com/v1/chat/completions — 額度不足");
        assert_eq!(e(200, r#"{"code":5}"#), "api.example.com/v1/chat/completions — 錯誤碼 5");
        assert!(e(200, r#"{"choices":[{"message":{"content":""}}]}"#).contains("模型沒有回傳內容"));
        match parse_response(&r, u, 200, r#"{"choices":[{"message":{"content":"","reasoning_content":"..."},"finish_reason":"length"}]}"#) {
            AiOut::Err { reasoning, error } => {
                assert!(reasoning);
                assert!(error.contains("思考"));
            }
            o => panic!("{o:?}"),
        }
        assert_eq!(net_error(u, true, "x", 120), "請求逾時（120 秒）");
        assert_eq!(net_error(u, false, "dns", 120), "網路錯誤：dns（api.example.com/v1/chat/completions）");
    }

    #[test]
    fn test_flow() {
        let t = test_request(&req(Kind::OpenAi)).unwrap();
        assert_eq!(t.timeout_secs, 20);
        assert!(t.body.unwrap().contains("\"max_tokens\":32"));
        assert_eq!(test_result(AiOut::Ok { text: "OK".into(), usage: None }, 12), TestResult::Ok { reply: "OK".into(), ms: 12 });
        assert!(matches!(test_result(AiOut::Err { error: "x".into(), reasoning: true }, 1), TestResult::Ok { .. }));
        assert_eq!(test_result(AiOut::Err { error: "x".into(), reasoning: false }, 1), TestResult::Failed { error: "x".into(), ms: 1 });
    }

    #[test]
    fn balances() {
        assert_eq!(balance_request("https://example.com", "k"), BalanceReq::Unsupported);
        assert_eq!(balance_request("https://api.deepseek.com/v1", ""), BalanceReq::Error("請先填入 API 金鑰".into()));
        let BalanceReq::Request(k, h) = balance_request("https://api.moonshot.cn/v1", "k") else { panic!() };
        assert_eq!((k, h.url.as_str()), (BalanceKind::Moonshot, "https://api.moonshot.cn/v1/users/me/balance"));
        let ds = r#"{"is_available":false,"balance_infos":[{"currency":"CNY","total_balance":"110.00","granted_balance":"10.00","topped_up_balance":"100.00"}]}"#;
        assert_eq!(parse_balance(BalanceKind::DeepSeek, "https://api.deepseek.com/user/balance", 200, ds).unwrap(), vec!["CNY 餘額 110.00（儲值 100.00，贈送 10.00）", "目前餘額不足，無法呼叫"]);
        let or = r#"{"data":{"total_credits":10.5,"total_usage":3.12345}}"#;
        assert_eq!(parse_balance(BalanceKind::OpenRouter, "https://openrouter.ai/api/v1/credits", 200, or).unwrap(), vec!["已購點數 10.5，已用 3.12345，剩餘 7.3766（美元）"]);
        let sf = r#"{"data":{"totalBalance":"5","balance":"1","chargeBalance":"4"}}"#;
        assert_eq!(parse_balance(BalanceKind::SiliconFlow, "https://api.siliconflow.cn/v1/user/info", 200, sf).unwrap()[0], "總餘額 5（贈送 1，儲值 4）");
        assert_eq!(parse_balance(BalanceKind::DeepSeek, "https://api.deepseek.com/x", 200, "{}").unwrap_err(), "服務沒有回傳餘額資料");
        assert_eq!(parse_balance(BalanceKind::DeepSeek, "https://api.deepseek.com/x", 401, "no  way").unwrap_err(), "401 api.deepseek.com — no way");
    }
}
