//! 文件內的表格 → 記憶體 SQLite → 唯讀查詢。只允許單一 SELECT／WITH 敘述，有逾時與列數上限。
use rusqlite::{types::ValueRef, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::Duration;

const MAX_ROWS: usize = 5000;
const TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Deserialize)]
pub struct SqlTable {
    /// 可用來引用此表的名稱（如 t1、標題、工作表名）
    pub names: Vec<String>,
    pub rows: Vec<Vec<Value>>,
}

#[derive(Serialize)]
pub struct SqlResult {
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Value>>,
    pub truncated: bool,
}

fn quote(id: &str) -> String {
    format!("\"{}\"", id.replace('"', "\"\""))
}

/// 表頭：第一列全是非空且不重複的字串才當欄名，否則用 c1、c2…（第一列算資料）。
fn columns_of(rows: &[Vec<Value>]) -> (Vec<String>, bool) {
    let width = rows.iter().map(|r| r.len()).max().unwrap_or(0).max(1);
    if let Some(head) = rows.first() {
        let names: Vec<String> = (0..width).map(|i| head.get(i).and_then(|v| v.as_str()).unwrap_or("").trim().to_string()).collect();
        let mut seen = std::collections::HashSet::new();
        if names.iter().all(|n| !n.is_empty() && seen.insert(n.to_lowercase())) {
            return (names, true);
        }
    }
    ((1..=width).map(|i| format!("c{i}")).collect(), false)
}

fn to_sql(v: &Value) -> rusqlite::types::Value {
    use rusqlite::types::Value as S;
    match v {
        Value::Null => S::Null,
        Value::Bool(b) => S::Integer(*b as i64),
        Value::Number(n) => match n.as_i64() {
            Some(i) => S::Integer(i),
            None => S::Real(n.as_f64().unwrap_or(0.0)),
        },
        Value::String(s) => S::Text(s.clone()),
        other => S::Text(other.to_string()),
    }
}

fn is_select(q: &str) -> bool {
    // 去掉前導的註解與空白，只准 SELECT / WITH 開頭，且不含第二個敘述
    let mut s = q.trim_start();
    loop {
        if let Some(r) = s.strip_prefix("--") {
            s = r.split_once('\n').map(|x| x.1).unwrap_or("").trim_start();
        } else if let Some(r) = s.strip_prefix("/*") {
            s = r.split_once("*/").map(|x| x.1).unwrap_or("").trim_start();
        } else {
            break;
        }
    }
    let head = s.get(..6).unwrap_or(s).to_ascii_lowercase();
    head.starts_with("select") || head.starts_with("with")
}

pub fn run(tables: &[SqlTable], query: &str) -> Result<SqlResult, String> {
    if !is_select(query) {
        return Err("只能執行 SELECT / WITH 查詢（唯讀）".into());
    }
    let conn = Connection::open_in_memory().map_err(|e| e.to_string())?;
    for t in tables {
        let (cols, has_head) = columns_of(&t.rows);
        let data = if has_head { &t.rows[1..] } else { &t.rows[..] };
        let mut done = std::collections::HashSet::new();
        for (k, name) in t.names.iter().enumerate() {
            if name.is_empty() || !done.insert(name.to_lowercase()) {
                continue;
            }
            if k == 0 {
                let defs = cols.iter().map(|c| quote(c)).collect::<Vec<_>>().join(",");
                conn.execute(&format!("CREATE TABLE {} ({})", quote(name), defs), []).map_err(|e| e.to_string())?;
                let marks = vec!["?"; cols.len()].join(",");
                let mut st = conn.prepare(&format!("INSERT INTO {} VALUES ({})", quote(name), marks)).map_err(|e| e.to_string())?;
                for r in data {
                    let vals: Vec<rusqlite::types::Value> = (0..cols.len()).map(|i| r.get(i).map(to_sql).unwrap_or(rusqlite::types::Value::Null)).collect();
                    st.execute(rusqlite::params_from_iter(vals)).map_err(|e| e.to_string())?;
                }
            } else {
                // 其餘名稱做成檢視，指向第一個名稱
                let _ = conn.execute(&format!("CREATE VIEW {} AS SELECT * FROM {}", quote(name), quote(&t.names[0])), []);
            }
        }
    }
    let handle = conn.get_interrupt_handle();
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
        if rx.recv_timeout(TIMEOUT).is_err() {
            handle.interrupt();
        }
    });
    let out = (|| -> Result<SqlResult, String> {
        let mut st = conn.prepare(query).map_err(|e| e.to_string())?;
        if !st.readonly() {
            return Err("只能執行唯讀查詢".into());
        }
        let columns: Vec<String> = st.column_names().iter().map(|s| s.to_string()).collect();
        let n = columns.len();
        let mut rows = Vec::new();
        let mut truncated = false;
        let mut q = st.query([]).map_err(|e| e.to_string())?;
        while let Some(r) = q.next().map_err(|e| e.to_string())? {
            if rows.len() >= MAX_ROWS {
                truncated = true;
                break;
            }
            rows.push(
                (0..n)
                    .map(|i| match r.get_ref(i) {
                        Ok(ValueRef::Null) | Err(_) => Value::Null,
                        Ok(ValueRef::Integer(v)) => Value::from(v),
                        Ok(ValueRef::Real(v)) => serde_json::Number::from_f64(v).map(Value::Number).unwrap_or(Value::Null),
                        Ok(ValueRef::Text(t)) => Value::String(String::from_utf8_lossy(t).into_owned()),
                        Ok(ValueRef::Blob(_)) => Value::String("[blob]".into()),
                    })
                    .collect(),
            );
        }
        Ok(SqlResult { columns, rows, truncated })
    })();
    let _ = tx.send(());
    out
}

#[tauri::command]
pub async fn sql_query(tables: Vec<SqlTable>, query: String) -> Result<SqlResult, String> {
    tauri::async_runtime::spawn_blocking(move || run(&tables, &query)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn t() -> SqlTable {
        SqlTable { names: vec!["t1".into(), "銷售".into()], rows: vec![vec![json!("name"), json!("qty")], vec![json!("a"), json!(2)], vec![json!("b"), json!(5)]] }
    }

    #[test]
    fn select_and_alias() {
        let r = run(&[t()], "SELECT name FROM \"銷售\" WHERE qty > 3").unwrap();
        assert_eq!(r.rows, vec![vec![json!("b")]]);
        assert_eq!(run(&[t()], "select sum(qty) as s from t1").unwrap().rows[0][0], json!(7));
    }

    #[test]
    fn rejects_writes() {
        assert!(run(&[t()], "DROP TABLE t1").is_err());
        assert!(run(&[t()], "WITH x AS (SELECT 1) DELETE FROM t1").is_err());
    }
}
