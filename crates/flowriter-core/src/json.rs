//! 極小的「字串陣列」JSON 讀寫，給 `dismissed.json` 用（格式與 JS 的 JSON.stringify 相容）。

/// 解析 `["a","b"]`。格式不對回傳 None；非字串元素會被略過（與 JS 端的 `typeof k === 'string'` 過濾一致）。
pub fn parse_string_array(src: &str) -> Option<Vec<String>> {
    let c: Vec<char> = src.chars().collect();
    let mut i = 0;
    let ws = |i: &mut usize| {
        while *i < c.len() && c[*i].is_whitespace() {
            *i += 1;
        }
    };
    ws(&mut i);
    if c.get(i) != Some(&'[') {
        return None;
    }
    i += 1;
    let mut out = Vec::new();
    loop {
        ws(&mut i);
        match c.get(i)? {
            ']' => return Some(out),
            ',' => i += 1,
            '"' => {
                let (s, next) = parse_string(&c, i)?;
                out.push(s);
                i = next;
            }
            _ => i = skip_value(&c, i)?,
        }
    }
}

fn skip_value(c: &[char], mut i: usize) -> Option<usize> {
    // 略過數字、true/false/null（簡化：吃到逗號或右括號為止；巢狀結構視為格式錯誤）
    while i < c.len() && !matches!(c[i], ',' | ']') {
        if matches!(c[i], '[' | '{' | '"') {
            return None;
        }
        i += 1;
    }
    Some(i)
}

fn hex4(c: &[char], i: usize) -> Option<u32> {
    let s: String = c.get(i..i + 4)?.iter().collect();
    u32::from_str_radix(&s, 16).ok()
}

pub(crate) fn parse_string(c: &[char], start: usize) -> Option<(String, usize)> {
    let mut i = start + 1;
    let mut s = String::new();
    while i < c.len() {
        match c[i] {
            '"' => return Some((s, i + 1)),
            '\\' => {
                i += 1;
                match *c.get(i)? {
                    '"' => s.push('"'),
                    '\\' => s.push('\\'),
                    '/' => s.push('/'),
                    'b' => s.push('\u{8}'),
                    'f' => s.push('\u{c}'),
                    'n' => s.push('\n'),
                    'r' => s.push('\r'),
                    't' => s.push('\t'),
                    'u' => {
                        let hi = hex4(c, i + 1)?;
                        i += 4;
                        if (0xD800..0xDC00).contains(&hi) && c.get(i + 1) == Some(&'\\') && c.get(i + 2) == Some(&'u') {
                            let lo = hex4(c, i + 3)?;
                            if (0xDC00..0xE000).contains(&lo) {
                                s.push(char::from_u32(0x10000 + ((hi - 0xD800) << 10) + (lo - 0xDC00))?);
                                i += 6;
                                i += 1;
                                continue;
                            }
                        }
                        s.push(char::from_u32(hi).unwrap_or('\u{fffd}'));
                    }
                    _ => return None,
                }
                i += 1;
            }
            ch => {
                s.push(ch);
                i += 1;
            }
        }
    }
    None
}

/// 與 JSON.stringify(string) 相同的字串輸出（含外側引號；非 ASCII 字元原樣輸出）
pub fn quote(it: &str) -> String {
    let mut out = String::with_capacity(it.len() + 2);
    out.push('"');
    for ch in it.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// 與 JSON.stringify(string[]) 相同的輸出（無空白）
pub fn stringify_string_array(items: &[String]) -> String {
    format!("[{}]", items.iter().map(|s| quote(s)).collect::<Vec<_>>().join(","))
}

/// 數字輸出：整數不帶小數點（與 JS 相同）
pub fn num(n: f64) -> String {
    if n.is_finite() && n.fract() == 0.0 && n.abs() < 9.0e15 {
        format!("{}", n as i64)
    } else if n.is_finite() {
        format!("{n}")
    } else {
        "null".into()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Val {
    Str(String),
    Num(f64),
    Other,
}

/// 解析「只有字串／數字／布林／null 值」的單層物件（時間膠囊檔就是這種）。格式不對回傳 None。
pub fn parse_flat_object(src: &str) -> Option<std::collections::HashMap<String, Val>> {
    let c: Vec<char> = src.chars().collect();
    let mut i = 0;
    let ws = |i: &mut usize| {
        while *i < c.len() && c[*i].is_whitespace() {
            *i += 1;
        }
    };
    ws(&mut i);
    if c.get(i) != Some(&'{') {
        return None;
    }
    i += 1;
    let mut out = std::collections::HashMap::new();
    loop {
        ws(&mut i);
        match c.get(i)? {
            '}' => return Some(out),
            ',' => i += 1,
            '"' => {
                let (k, next) = parse_string(&c, i)?;
                i = next;
                ws(&mut i);
                if c.get(i) != Some(&':') {
                    return None;
                }
                i += 1;
                ws(&mut i);
                if c.get(i) == Some(&'"') {
                    let (v, next) = parse_string(&c, i)?;
                    out.insert(k, Val::Str(v));
                    i = next;
                } else {
                    let start = i;
                    let end = skip_value(&c, i).map(|e| e).filter(|_| true)?;
                    let end = (start..end).find(|j| c[*j] == '}').unwrap_or(end);
                    let raw: String = c[start..end].iter().collect::<String>().trim().to_string();
                    out.insert(k, raw.parse::<f64>().map(Val::Num).unwrap_or(Val::Other));
                    i = end;
                }
            }
            _ => return None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn roundtrip_and_js_compat() {
        let v = vec!["a".to_string(), "引\"號\\".into(), "換\n行".into(), "😀".into(), "\u{1}".into()];
        let s = stringify_string_array(&v);
        assert_eq!(s, "[\"a\",\"引\\\"號\\\\\",\"換\\n行\",\"😀\",\"\\u0001\"]");
        assert_eq!(parse_string_array(&s).unwrap(), v);
        // JS 在某些情況會輸出代理對跳脫
        assert_eq!(parse_string_array("[\"\\ud83d\\ude00\", 5, \"x\" , null]").unwrap(), vec!["😀", "x"]);
        assert_eq!(parse_string_array(" [ ] ").unwrap(), Vec::<String>::new());
        assert!(parse_string_array("{\"a\":1}").is_none());
        assert!(parse_string_array("[\"unterminated").is_none());
    }
}
