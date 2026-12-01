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
    fn csv_roundtrip_escape() {
        assert_eq!(csv_escape(&Value::String("a,b".into())), "\"a,b\"");
        assert_eq!(csv_escape(&Value::Null), "");
    }
}
