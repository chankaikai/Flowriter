//! 極簡網址拆解（只處理 http／https 這類「scheme://host[:port]/path」），給錯誤訊息與餘額查詢用。

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Url {
    pub scheme: String,
    /// 含連接埠（與 JS 的 URL.host 相同）
    pub host: String,
    /// 小寫、不含連接埠（與 URL.hostname 相同）
    pub hostname: String,
    pub pathname: String,
}

pub fn parse(u: &str) -> Option<Url> {
    let (scheme, rest) = u.trim().split_once("://")?;
    if scheme.is_empty() || !scheme.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'-' || b == b'.') {
        return None;
    }
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..end];
    let after = &rest[end..];
    let authority = authority.rsplit_once('@').map(|(_, h)| h).unwrap_or(authority);
    if authority.is_empty() {
        return None;
    }
    let pathname = {
        let p = after.split(['?', '#']).next().unwrap_or("");
        if p.is_empty() { "/".to_string() } else { p.to_string() }
    };
    let hostname = if let Some(stripped) = authority.strip_prefix('[') {
        format!("[{}", stripped.split(']').next().unwrap_or("")) + "]"
    } else {
        authority.rsplit_once(':').filter(|(_, port)| port.bytes().all(|b| b.is_ascii_digit())).map(|(h, _)| h).unwrap_or(authority).to_string()
    };
    Some(Url { scheme: scheme.to_ascii_lowercase(), host: authority.to_ascii_lowercase(), hostname: hostname.to_ascii_lowercase(), pathname })
}

impl Url {
    pub fn origin(&self) -> String {
        format!("{}://{}", self.scheme, self.host)
    }
}

/// 對應 shared/aiHosts.ts 的 hostOf
pub fn host_of(base_url: &str) -> String {
    parse(base_url).map(|u| u.hostname).unwrap_or_default()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BalanceKind {
    DeepSeek,
    Moonshot,
    SiliconFlow,
    OpenRouter,
}

pub fn balance_kind(base_url: &str) -> Option<BalanceKind> {
    match host_of(base_url).as_str() {
        "api.deepseek.com" => Some(BalanceKind::DeepSeek),
        "api.moonshot.cn" | "api.moonshot.ai" => Some(BalanceKind::Moonshot),
        "api.siliconflow.cn" | "api.siliconflow.com" => Some(BalanceKind::SiliconFlow),
        "openrouter.ai" => Some(BalanceKind::OpenRouter),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parse_urls() {
        let u = parse("https://API.DeepSeek.com:8443/v1/chat/completions?x=1#h").unwrap();
        assert_eq!((u.hostname.as_str(), u.host.as_str(), u.pathname.as_str()), ("api.deepseek.com", "api.deepseek.com:8443", "/v1/chat/completions"));
        assert_eq!(u.origin(), "https://api.deepseek.com:8443");
        assert_eq!(parse("http://127.0.0.1:36677").unwrap().pathname, "/");
        assert_eq!(parse("http://user:pw@host.io/a").unwrap().host, "host.io");
        assert_eq!(parse("http://[::1]:80/x").unwrap().hostname, "[::1]");
        assert!(parse("no scheme").is_none());
        assert!(parse("http:///x").is_none());
    }
    #[test]
    fn balance_kinds() {
        assert_eq!(balance_kind("https://api.deepseek.com/v1"), Some(BalanceKind::DeepSeek));
        assert_eq!(balance_kind("https://api.moonshot.ai/v1"), Some(BalanceKind::Moonshot));
        assert_eq!(balance_kind("https://openrouter.ai/api/v1"), Some(BalanceKind::OpenRouter));
        assert_eq!(balance_kind("https://example.com"), None);
        assert_eq!(balance_kind("garbage"), None);
    }
}
