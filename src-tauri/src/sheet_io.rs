//! 試算表檔案匯入／匯出：xlsx（calamine 讀、rust_xlsxwriter 寫）與 csv。
//! 與前端約定的中介格式（簡單的二維網格）：
//!   { sheets: [{ name, rows: [[cell, ...], ...] }] }，cell 為 字串 / 數字 / 布林 / null。
use calamine::{open_workbook_auto, Data, Reader};
use rust_xlsxwriter::Workbook;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize, Deserialize)]
pub struct SheetGrid {
    pub name: String,
    pub rows: Vec<Vec<Value>>,
}

#[derive(Serialize, Deserialize)]
pub struct Grid {
    pub sheets: Vec<SheetGrid>,
}

fn cell(d: &Data) -> Value {
    match d {
        Data::Empty => Value::Null,
        Data::String(s) => Value::String(s.clone()),
        Data::Float(f) => serde_json::Number::from_f64(*f).map(Value::Number).unwrap_or(Value::Null),
        Data::Int(i) => Value::Number((*i).into()),
        Data::Bool(b) => Value::Bool(*b),
        other => Value::String(other.to_string()),
    }
}

fn read_xlsx(path: &str) -> Result<Grid, String> {
    let mut wb = open_workbook_auto(path).map_err(|e| e.to_string())?;
    let names = wb.sheet_names().to_vec();
    let mut sheets = Vec::new();
    for n in names {
        let range = wb.worksheet_range(&n).map_err(|e| e.to_string())?;
        let rows = range.rows().map(|r| r.iter().map(cell).collect()).collect();
        sheets.push(SheetGrid { name: n, rows });
    }
    Ok(Grid { sheets })
}

/// 純數字轉數值；前導 0（如 007、電話）保留為文字。
fn csv_value(s: String) -> Value {
    let keep_text = s.len() > 1 && s.starts_with('0') && !s.starts_with("0.");
    if !keep_text {
        if let Some(n) = s.trim().parse::<f64>().ok().filter(|n| n.is_finite()) {
            if let Some(num) = serde_json::Number::from_f64(n) {
                return Value::Number(num);
            }
        }
    }
    Value::String(s)
}

/// 簡易 CSV 解析（支援雙引號、引號內逗號／換行、"" 跳脫、CRLF、BOM）。
pub fn parse_csv(text: &str) -> Vec<Vec<Value>> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let (mut rows, mut row, mut field) = (Vec::new(), Vec::new(), String::new());
    let (mut quoted, mut chars) = (false, text.chars().peekable());
    let push_field = |row: &mut Vec<Value>, f: &mut String| {
        let s = std::mem::take(f);
        row.push(if s.is_empty() { Value::Null } else { csv_value(s) });
    };
    while let Some(c) = chars.next() {
        match (quoted, c) {
            (true, '"') if chars.peek() == Some(&'"') => {
                field.push('"');
                chars.next();
            }
            (true, '"') => quoted = false,
            (true, _) => field.push(c),
            (false, '"') => quoted = true,
            (false, ',') => push_field(&mut row, &mut field),
            (false, '\r') => {}
            (false, '\n') => {
                push_field(&mut row, &mut field);
                rows.push(std::mem::take(&mut row));
            }
            (false, _) => field.push(c),
        }
    }
    if !field.is_empty() || !row.is_empty() {
        push_field(&mut row, &mut field);
        rows.push(row);
    }
    rows
}

fn csv_escape(v: &Value) -> String {
    let s = match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    };
    if s.contains(['"', ',', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s
    }
}

fn write_xlsx(path: &str, g: &Grid) -> Result<(), String> {
    let mut wb = Workbook::new();
    for (i, sh) in g.sheets.iter().enumerate() {
        let ws = wb.add_worksheet();
        let name: String = sh.name.chars().filter(|c| !"[]:*?/\\".contains(*c)).take(31).collect();
        ws.set_name(if name.is_empty() { format!("Sheet{}", i + 1) } else { name }).map_err(|e| e.to_string())?;
        for (r, row) in sh.rows.iter().enumerate() {
            for (c, v) in row.iter().enumerate() {
                let (r, c) = (r as u32, c as u16);
                match v {
                    Value::Null => continue,
                    Value::Number(n) => ws.write_number(r, c, n.as_f64().unwrap_or(0.0)),
                    Value::Bool(b) => ws.write_boolean(r, c, *b),
                    Value::String(s) => ws.write_string(r, c, s),
                    other => ws.write_string(r, c, other.to_string()),
                }
                .map_err(|e| e.to_string())?;
            }
        }
    }
    wb.save(path).map_err(|e| e.to_string())
}

/// 選檔並讀成網格；取消回 None。
#[tauri::command]
pub async fn sheet_import(app: tauri::AppHandle, path: Option<String>) -> Result<Option<Grid>, String> {
    let p = match path {
        Some(p) => p,
        None => match app
            .dialog()
            .file()
            .add_filter("試算表", &["xlsx", "xlsm", "xls", "ods", "csv"])
            .blocking_pick_file()
            .and_then(|f| f.into_path().ok())
        {
            Some(p) => p.to_string_lossy().into_owned(),
            None => return Ok(None),
        },
    };
    let lower = p.to_lowercase();
    if lower.ends_with(".csv") {
        let text = std::fs::read_to_string(&p).map_err(|e| e.to_string())?;
        let name = std::path::Path::new(&p).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or("Sheet1".into());
        return Ok(Some(Grid { sheets: vec![SheetGrid { name, rows: parse_csv(&text) }] }));
    }
    read_xlsx(&p).map(Some)
}

/// 另存為 xlsx 或 csv（依副檔名；csv 只輸出第一張表）；回傳路徑，取消回 None。
#[tauri::command(rename_all = "camelCase")]
pub async fn sheet_export(app: tauri::AppHandle, suggested: String, grid: Grid) -> Result<Option<String>, String> {
    let Some(p) = app
        .dialog()
        .file()
        .set_file_name(&suggested)
        .add_filter("Excel", &["xlsx"])
        .add_filter("CSV", &["csv"])
        .blocking_save_file()
        .and_then(|f| f.into_path().ok())
    else {
        return Ok(None);
    };
    let s = p.to_string_lossy().into_owned();
    if s.to_lowercase().ends_with(".csv") {
        let rows = grid.sheets.first().map(|x| &x.rows[..]).unwrap_or(&[]);
        let mut out = String::from("\u{feff}");
        for r in rows {
            out.push_str(&r.iter().map(csv_escape).collect::<Vec<_>>().join(","));
            out.push_str("\r\n");
        }
        std::fs::write(&p, out).map_err(|e| e.to_string())?;
    } else {
        write_xlsx(&s, &grid)?;
    }
    Ok(Some(s))
}

fn cellv(v: &Value) -> Value {
    match v {
        Value::Null | Value::Bool(_) | Value::Number(_) | Value::String(_) => v.clone(),
        other => Value::String(other.to_string()),
    }
}

/// JSON → 網格：二維陣列、物件陣列（第一列為鍵名），或 `{ "任意鍵": [ … ] }` 取第一個陣列欄位。
pub fn json_to_grid(v: &Value) -> Option<Vec<Vec<Value>>> {
    match v {
        Value::Array(a) if a.iter().all(|x| x.is_array()) => {
            Some(a.iter().map(|r| r.as_array().unwrap().iter().map(cellv).collect()).collect())
        }
        Value::Array(a) if !a.is_empty() && a.iter().all(|x| x.is_object()) => {
            let mut keys: Vec<String> = Vec::new();
            for o in a {
                for k in o.as_object().unwrap().keys() {
                    if !keys.contains(k) {
                        keys.push(k.clone());
                    }
                }
            }
            let mut rows = vec![keys.iter().map(|k| Value::String(k.clone())).collect::<Vec<_>>()];
            for o in a {
                rows.push(keys.iter().map(|k| o.get(k).map(cellv).unwrap_or(Value::Null)).collect());
            }
            Some(rows)
        }
        Value::Object(m) => m.values().find(|x| x.is_array()).and_then(json_to_grid),
        _ => None,
    }
}

fn text_to_grid(name: &str, text: &str, hint: &str) -> Result<Grid, String> {
    let h = hint.to_lowercase();
    let t = text.trim_start();
    let rows = if h.contains("json") || t.starts_with('[') || t.starts_with('{') {
        let v: Value = serde_json::from_str(text).map_err(|e| format!("JSON 解析失敗：{e}"))?;
        json_to_grid(&v).ok_or("JSON 需為二維陣列或物件陣列")?
    } else {
        parse_csv(text)
    };
    Ok(Grid { sheets: vec![SheetGrid { name: name.into(), rows }] })
}

/// 讀取資料來源：本機檔案路徑（csv / json / xlsx…）或 http(s) 網址（csv / json）。
#[tauri::command]
pub async fn sheet_fetch(source: String) -> Result<Grid, String> {
    let s = source.trim().to_string();
    if s.starts_with("http://") || s.starts_with("https://") {
        let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().map_err(|e| e.to_string())?;
        let resp = client.get(&s).send().await.map_err(|e| e.to_string())?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {}", resp.status()));
        }
        if resp.content_length().unwrap_or(0) > 5_000_000 {
            return Err("檔案超過 5 MB".into());
        }
        let ctype = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
        if bytes.len() > 5_000_000 {
            return Err("檔案超過 5 MB".into());
        }
        let text = String::from_utf8_lossy(&bytes).into_owned();
        let name = s.rsplit('/').next().unwrap_or("Sheet1").split('?').next().unwrap_or("Sheet1");
        return text_to_grid(if name.is_empty() { "Sheet1" } else { name }, &text, &format!("{ctype} {s}"));
    }
    let path = std::path::Path::new(&s);
    let lower = s.to_lowercase();
    if lower.ends_with(".json") {
        let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        return text_to_grid("Sheet1", &text, "json");
    }
    if lower.ends_with(".csv") || lower.ends_with(".txt") {
        let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        return text_to_grid("Sheet1", &text, "csv");
    }
    read_xlsx(&s)
}

/// 只選檔、回傳路徑（給「資料來源」對話框用）。
#[tauri::command]
pub async fn sheet_pick_path(app: tauri::AppHandle) -> Option<String> {
    let p = app.dialog().file().add_filter("資料檔", &["csv", "json", "xlsx", "xls", "ods", "txt"]).blocking_pick_file()?.into_path().ok()?;
    Some(p.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn csv_quotes_and_numbers() {
        let r = parse_csv("a,\"b,\"\"c\"\"\"\r\n1,2.5\n");
        assert_eq!(r[0][1], Value::String("b,\"c\"".into()));
        assert_eq!(r[1][0], serde_json::json!(1.0));
        assert_eq!(r.len(), 2);
    }

    #[test]
    fn json_shapes() {
        let a = serde_json::json!([{"a":1,"b":"x"},{"a":2}]);
        let g = json_to_grid(&a).unwrap();
        assert_eq!(g[0], vec![serde_json::json!("a"), serde_json::json!("b")]);
        assert_eq!(g[2][1], Value::Null);
        assert!(json_to_grid(&serde_json::json!({"data":[[1,2]]})).is_some());
    }

    #[test]
    fn csv_roundtrip_escape() {
        assert_eq!(csv_escape(&Value::String("a,b".into())), "\"a,b\"");
        assert_eq!(csv_escape(&Value::Null), "");
    }
}
