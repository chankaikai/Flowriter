//! 通用的小型 JSON 值（解析、取值、輸出），給 AI 回應、圖床回應這類「要看結構」的地方用。

use crate::json;

#[derive(Debug, Clone, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<Json>),
    /// 保留鍵的順序（輸出時與寫入順序相同）
    Obj(Vec<(String, Json)>),
}

impl Json {
    pub fn parse(src: &str) -> Option<Json> {
        let c: Vec<char> = src.chars().collect();
        let mut i = 0;
        let v = value(&c, &mut i, 0)?;
        ws(&c, &mut i);
        (i == c.len()).then_some(v)
    }

    pub fn get(&self, key: &str) -> Option<&Json> {
        match self {
            Json::Obj(kv) => kv.iter().find(|(k, _)| k == key).map(|(_, v)| v),
            _ => None,
        }
    }

    pub fn at(&self, idx: usize) -> Option<&Json> {
        match self {
            Json::Arr(v) => v.get(idx),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Json::Str(s) => Some(s),
            _ => None,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Json::Num(n) => Some(*n),
            _ => None,
        }
    }

    pub fn as_arr(&self) -> &[Json] {
        match self {
            Json::Arr(v) => v,
            _ => &[],
        }
    }

    pub fn is_obj(&self) -> bool {
        matches!(self, Json::Obj(_))
    }

    /// JS 的「真值」判斷
    pub fn truthy(&self) -> bool {
        match self {
            Json::Null => false,
            Json::Bool(b) => *b,
            Json::Num(n) => *n != 0.0 && !n.is_nan(),
            Json::Str(s) => !s.is_empty(),
            _ => true,
        }
    }

    /// 與 JS `String(x)` 對純量的結果一致
    pub fn js_string(&self) -> String {
        match self {
            Json::Null => "null".into(),
            Json::Bool(b) => b.to_string(),
            Json::Num(n) => json::num(*n),
            Json::Str(s) => s.clone(),
            Json::Arr(_) => "[object Array]".into(),
            Json::Obj(_) => "[object Object]".into(),
        }
    }

    /// 與 JSON.stringify 相同的輸出（無空白）
    pub fn stringify(&self) -> String {
        match self {
            Json::Null => "null".into(),
            Json::Bool(b) => b.to_string(),
            Json::Num(n) => json::num(*n),
            Json::Str(s) => json::quote(s),
            Json::Arr(v) => format!("[{}]", v.iter().map(Json::stringify).collect::<Vec<_>>().join(",")),
            Json::Obj(kv) => format!("{{{}}}", kv.iter().map(|(k, v)| format!("{}:{}", json::quote(k), v.stringify())).collect::<Vec<_>>().join(",")),
        }
    }
}

/// 方便組物件：`obj([("a", s("x")), ("n", n(1.0))])`
pub fn obj<const N: usize>(items: [(&str, Json); N]) -> Json {
    Json::Obj(items.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}
pub fn s(v: &str) -> Json {
    Json::Str(v.to_string())
}
pub fn n(v: f64) -> Json {
    Json::Num(v)
}

fn ws(c: &[char], i: &mut usize) {
    while *i < c.len() && c[*i].is_whitespace() {
        *i += 1;
    }
}

fn value(c: &[char], i: &mut usize, depth: usize) -> Option<Json> {
    if depth > 64 {
        return None;
    }
    ws(c, i);
    match *c.get(*i)? {
        '{' => {
            *i += 1;
            let mut kv = Vec::new();
            loop {
                ws(c, i);
                match *c.get(*i)? {
                    '}' => {
                        *i += 1;
                        return Some(Json::Obj(kv));
                    }
                    ',' => *i += 1,
                    '"' => {
                        let (k, next) = json::parse_string(c, *i)?;
                        *i = next;
                        ws(c, i);
                        if *c.get(*i)? != ':' {
                            return None;
                        }
                        *i += 1;
                        let v = value(c, i, depth + 1)?;
                        // 重複的鍵以後面的為準（與 JS 相同）
                        if let Some(slot) = kv.iter_mut().find(|(kk, _): &&mut (String, Json)| *kk == k) {
                            slot.1 = v;
                        } else {
                            kv.push((k, v));
                        }
                    }
                    _ => return None,
                }
            }
        }
        '[' => {
            *i += 1;
            let mut v = Vec::new();
            loop {
                ws(c, i);
                match *c.get(*i)? {
                    ']' => {
                        *i += 1;
                        return Some(Json::Arr(v));
                    }
                    ',' => *i += 1,
                    _ => v.push(value(c, i, depth + 1)?),
                }
            }
        }
        '"' => {
            let (s, next) = json::parse_string(c, *i)?;
            *i = next;
            Some(Json::Str(s))
        }
        _ => {
            let start = *i;
            while *i < c.len() && !matches!(c[*i], ',' | ']' | '}') && !c[*i].is_whitespace() {
                *i += 1;
            }
            let t: String = c[start..*i].iter().collect();
            match t.as_str() {
                "true" => Some(Json::Bool(true)),
                "false" => Some(Json::Bool(false)),
                "null" => Some(Json::Null),
                _ => t.parse::<f64>().ok().filter(|v| v.is_finite()).map(Json::Num),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_and_navigate() {
        let j = Json::parse(r#" {"a":{"b":[1,{"c":"深"}]},"t":true,"n":null,"x":-1.5e2,"a":9} "#).unwrap();
        assert_eq!(j.get("a").unwrap().as_f64(), Some(9.0), "重複鍵取後者");
        let j = Json::parse(r#"{"a":{"b":[1,{"c":"深"}]},"x":-1.5e2}"#).unwrap();
        assert_eq!(j.get("a").unwrap().get("b").unwrap().at(1).unwrap().get("c").unwrap().as_str(), Some("深"));
        assert_eq!(j.get("x").unwrap().as_f64(), Some(-150.0));
        assert!(Json::parse("{").is_none());
        assert!(Json::parse("[1,]x").is_none());
        assert!(Json::parse("not json").is_none());
        assert!(Json::parse("").is_none());
    }

    #[test]
    fn stringify_matches_js() {
        let j = obj([("model", s("m")), ("max_tokens", n(4096.0)), ("t", n(0.3)), ("msgs", Json::Arr(vec![obj([("role", s("user")), ("content", s("引\"號\n"))])]))]);
        assert_eq!(j.stringify(), r#"{"model":"m","max_tokens":4096,"t":0.3,"msgs":[{"role":"user","content":"引\"號\n"}]}"#);
        assert_eq!(Json::parse(&j.stringify()).unwrap(), j);
    }

    #[test]
    fn js_semantics() {
        assert!(!Json::Str(String::new()).truthy());
        assert!(!Json::Num(0.0).truthy());
        assert!(Json::Arr(vec![]).truthy());
        assert_eq!(Json::Num(110.0).js_string(), "110");
        assert_eq!(Json::Num(12.5).js_string(), "12.5");
    }
}
