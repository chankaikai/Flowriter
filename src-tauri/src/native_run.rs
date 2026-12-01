//! 原生語言（C／C++／Rust／Go／Java／Ruby／PHP／Perl／Lua）代碼塊的執行。
//! 對應 `src/main/nativeRun.ts`；安全規則表由 `src/shared/native.ts` 產生（`native_rules.rs`）。
//! 注意：程式直接跑在使用者電腦上，沒有沙盒；黑名單只是盡力攔截。

use crate::native_rules::{lang_rules, Rule, COMMON};
use fancy_regex::Regex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MAX_CODE: usize = 20_000;
const MAX_OUT_BYTES: usize = 64 * 1024;
const COMPILE_TIMEOUT_MS: u64 = 20_000;
const RUN_TIMEOUT_MS: u64 = 5_000;
static SEQ: AtomicUsize = AtomicUsize::new(0);

struct Lang {
    id: &'static str,
    ext: &'static str,
    tools: &'static [&'static str],
    hint: &'static str,
    compiled: bool,
}

const LANGS: &[Lang] = &[
    Lang { id: "c", ext: "c", tools: &["gcc", "cc", "clang"], hint: "請安裝 gcc 或 clang（Windows 可裝 MinGW-w64／MSYS2）", compiled: true },
    Lang { id: "cpp", ext: "cpp", tools: &["g++", "clang++"], hint: "請安裝 g++ 或 clang++（Windows 可裝 MinGW-w64／MSYS2）", compiled: true },
    Lang { id: "rust", ext: "rs", tools: &["rustc"], hint: "請安裝 Rust（rustup）", compiled: true },
    Lang { id: "go", ext: "go", tools: &["go"], hint: "請安裝 Go", compiled: false },
    Lang { id: "java", ext: "java", tools: &["java"], hint: "請安裝 JDK 11 以上（需要 java 指令）", compiled: false },
    Lang { id: "ruby", ext: "rb", tools: &["ruby"], hint: "請安裝 Ruby", compiled: false },
    Lang { id: "php", ext: "php", tools: &["php"], hint: "請安裝 PHP CLI", compiled: false },
    Lang { id: "perl", ext: "pl", tools: &["perl"], hint: "請安裝 Perl", compiled: false },
    Lang { id: "lua", ext: "lua", tools: &["lua", "lua5.4", "luajit"], hint: "請安裝 Lua", compiled: false },
];

fn find_lang(tag: &str) -> Option<&'static Lang> {
    let id = match tag.trim().to_lowercase().as_str() {
        "c" | "h" => "c",
        "cpp" | "c++" | "cc" | "cxx" => "cpp",
        "rust" | "rs" => "rust",
        "go" | "golang" => "go",
        "java" => "java",
        "ruby" | "rb" => "ruby",
        "php" => "php",
        "perl" | "pl" => "perl",
        "lua" => "lua",
        _ => return None,
    };
    LANGS.iter().find(|l| l.id == id)
}

fn compile_rule(r: &Rule) -> Result<Regex, String> {
    let pat = if r.1 { format!("(?i){}", r.0) } else { r.0.to_string() };
    Regex::new(&pat).map_err(|e| format!("規則無法編譯：{e}"))
}

/// 會被擋下的原因；規則編譯失敗時「拒絕執行」（寧可擋掉也不放行）
fn blocked(lang: &Lang, code: &str) -> Result<Vec<&'static str>, String> {
    let mut out = Vec::new();
    for r in COMMON.iter().chain(lang_rules(lang.id).iter()) {
        if compile_rule(r)?.is_match(code).map_err(|e| e.to_string())? {
            out.push(r.2);
        }
    }
    Ok(out)
}

#[derive(Default)]
pub struct NativeActive(Mutex<HashMap<String, Arc<AtomicBool>>>);

struct Step {
    ok: bool,
    code: Option<i32>,
    out: Vec<(bool, String)>, // (是否 stderr, 文字)
    truncated: bool,
    timed_out: bool,
    missing: bool,
    stopped: bool,
}

fn kill_tree(pid: u32) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill").args(["/pid", &pid.to_string(), "/T", "/F"]).creation_flags(0x0800_0000).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-9", &format!("-{pid}")]).status();
    }
}

fn clean_env(dir: &Path) -> Vec<(String, String)> {
    let secret = Regex::new(r"(?i)KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE").unwrap();
    let mut env: Vec<(String, String)> = std::env::vars().filter(|(k, _)| !secret.is_match(k).unwrap_or(true)).collect();
    let d = dir.to_string_lossy().into_owned();
    for k in ["TMPDIR", "TEMP", "TMP"] {
        env.retain(|(n, _)| !n.eq_ignore_ascii_case(k));
        env.push((k.into(), d.clone()));
    }
    env
}

fn run_step(stop: &Arc<AtomicBool>, cmd: &str, args: &[String], cwd: &Path, timeout_ms: u64, collect: bool, extra_env: &[(String, String)]) -> Step {
    let mut step = Step { ok: false, code: None, out: Vec::new(), truncated: false, timed_out: false, missing: false, stopped: false };
    let mut c = Command::new(cmd);
    c.args(args).current_dir(cwd).env_clear().envs(clean_env(cwd)).envs(extra_env.iter().cloned()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        c.process_group(0);
    }
    let mut child = match c.spawn() {
        Ok(ch) => ch,
        Err(_) => {
            step.missing = true;
            return step;
        }
    };
    let pid = child.id();
    let shared: Arc<Mutex<(Vec<(bool, String)>, usize, bool)>> = Arc::new(Mutex::new((Vec::new(), 0, false)));
    let mut readers = Vec::new();
    for (is_err, pipe) in [(false, child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>)), (true, child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>))] {
        let Some(mut pipe) = pipe else { continue };
        let sh = shared.clone();
        readers.push(std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while let Ok(n) = pipe.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let mut g = sh.lock().unwrap();
                if g.2 {
                    continue;
                }
                g.1 += n;
                if g.1 > MAX_OUT_BYTES {
                    g.2 = true;
                    kill_tree(pid);
                    continue;
                }
                if collect || is_err {
                    let text = String::from_utf8_lossy(&buf[..n]).replace("\r\n", "\n");
                    for line in text.split('\n') {
                        if ["_JAVA_OPTIONS", "JAVA_TOOL_OPTIONS", "JDK_JAVA_OPTIONS"].iter().any(|k| line.starts_with(&format!("Picked up {k}"))) {
                            continue;
                        }
                        g.0.push((is_err, line.to_string()));
                    }
                }
            }
        }));
    }
    let t0 = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break Some(s),
            Ok(None) => {}
            Err(_) => break None,
        }
        if stop.load(Ordering::SeqCst) && !step.stopped {
            step.stopped = true;
            kill_tree(pid);
        }
        if t0.elapsed() > Duration::from_millis(timeout_ms) && !step.timed_out {
            step.timed_out = true;
            kill_tree(pid);
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let _ = child.kill(); // 保險：確保已結束，讀取執行緒才會收到 EOF
    let _ = child.wait();
    for r in readers {
        let _ = r.join();
    }
    let g = shared.lock().unwrap();
    step.out = g.0.clone();
    step.truncated = g.2;
    step.code = status.and_then(|s| s.code());
    step.ok = status.map(|s| s.success()).unwrap_or(false) && !step.timed_out && !step.stopped && !step.truncated;
    while step.out.last().map(|(_, t)| t.is_empty()).unwrap_or(false) {
        step.out.pop();
    }
    step
}

/// 一個可嘗試的執行檔：指令、放在檔案前面／後面的額外參數、額外環境變數
struct Cand {
    cmd: String,
    pre: Vec<String>,
    post: Vec<String>,
    env: Vec<(String, String)>,
    label: String,
}

/// 依「來源」決定要試哪些執行檔。`source`：`system`＝只用本機、`bundled`＝只用下載的工具包、其他＝先本機再下載的
fn candidates(lang: &Lang, root: &Option<std::path::PathBuf>, source: &str) -> Vec<Cand> {
    let sys = || -> Vec<Cand> { lang.tools.iter().map(|t| Cand { cmd: t.to_string(), pre: vec![], post: vec![], env: vec![], label: t.to_string() }).collect() };
    let bundled = || -> Vec<Cand> {
        let (Some(root), Some(k)) = (root, flowriter_core::toolchain::for_lang(lang.id)) else { return vec![] };
        let exe = root.join(k.id).join(k.exe);
        if !exe.is_file() {
            return vec![];
        }
        let (mut pre, mut post, mut env) = (vec![], vec![], vec![]);
        match lang.id {
            "c" => pre.push("cc".to_string()),
            "cpp" => pre.push("c++".to_string()),
            // Rust 用 Zig 當連結器：工具包裡附了 zigcc.exe 與 linker-args.txt（打包時試出能用的參數，{LINKER} 代表 zigcc.exe）
            "rust" => {
                let dir = root.join("rust");
                let lk = dir.join("zigcc.exe").to_string_lossy().into_owned();
                let txt = std::fs::read_to_string(dir.join("linker-args.txt")).unwrap_or_else(|_| "-C\nlinker={LINKER}".to_string());
                post.extend(txt.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).map(|l| l.replace("{LINKER}", &lk)));
            }
            "go" => env.push(("GOTOOLCHAIN".to_string(), "local".to_string())),
            _ => {}
        }
        vec![Cand { cmd: exe.to_string_lossy().into_owned(), pre, post, env, label: k.name.to_string() }]
    };
    match source {
        "system" => sys(),
        "bundled" => bundled(),
        _ => {
            let mut a = sys();
            a.extend(bundled());
            a
        }
    }
}

fn lines_json(out: &[(bool, String)]) -> Value {
    Value::Array(out.iter().map(|(e, t)| json!({ "kind": if *e { "error" } else { "log" }, "text": t })).collect())
}

fn result(t0: Instant, status: &str, lines: Value, message: Option<String>, exit: Option<Option<i32>>, truncated: bool) -> Value {
    let mut v = json!({ "status": status, "lines": lines, "truncated": truncated, "ms": t0.elapsed().as_millis() as u64 });
    if let Some(m) = message {
        v["message"] = json!(m);
    }
    if let Some(c) = exit {
        v["exitCode"] = json!(c);
    }
    v
}

fn run(stop: Arc<AtomicBool>, lang_tag: &str, code: &str, root: Option<std::path::PathBuf>, source: &str) -> Value {
    let t0 = Instant::now();
    let blocked_res = |m: String| result(t0, "blocked", json!([]), Some(m), None, false);
    let Some(lang) = find_lang(lang_tag) else { return blocked_res("不支援這個語言".into()) };
    if code.trim().is_empty() {
        return blocked_res("代碼塊是空的".into());
    }
    if code.chars().count() > MAX_CODE {
        return blocked_res(format!("程式碼超過 {MAX_CODE} 字，不執行"));
    }
    match blocked(lang, code) {
        Ok(b) if !b.is_empty() => return blocked_res(format!("為了保護你的電腦，已拒絕執行：{}", b[0])),
        Ok(_) => {}
        Err(e) => return blocked_res(format!("安全規則載入失敗，已拒絕執行（{e}）")),
    }
    let dir = std::env::temp_dir().join(format!("flowiter-run-{}-{}", std::process::id(), SEQ.fetch_add(1, Ordering::Relaxed)));
    if std::fs::create_dir_all(&dir).is_err() {
        return result(t0, "error", json!([]), Some("無法建立暫存資料夾".into()), None, false);
    }
    let out = run_in(&stop, lang, code, &dir, t0, &root, source);
    // 只刪我們建立的暫存資料夾
    if dir.to_string_lossy().contains("flowiter-run-") {
        let _ = std::fs::remove_dir_all(&dir);
    }
    out
}

fn run_in(stop: &Arc<AtomicBool>, lang: &Lang, code: &str, dir: &Path, t0: Instant, root: &Option<std::path::PathBuf>, source: &str) -> Value {
    let file = if lang.id == "java" { "Main.java".to_string() } else { format!("main.{}", lang.ext) };
    let src = dir.join(&file);
    if std::fs::write(&src, code).is_err() {
        return result(t0, "error", json!([]), Some("無法寫入暫存檔".into()), None, false);
    }
    let exe = dir.join(if cfg!(windows) { "prog.exe" } else { "prog" });
    let (s, e) = (src.to_string_lossy().into_owned(), exe.to_string_lossy().into_owned());
    let args: Vec<String> = match lang.id {
        "c" => vec![s, "-o".into(), e, "-lm".into()],
        "cpp" => vec![s, "-o".into(), e, "-std=c++17".into()],
        "rust" => vec![s, "-o".into(), e],
        "go" => vec!["run".into(), s],
        _ => vec![s],
    };
    let timeout = if lang.compiled { COMPILE_TIMEOUT_MS } else { RUN_TIMEOUT_MS + 15_000 };
    let cands = candidates(lang, root, source);
    let mut first: Option<(Step, String)> = None;
    for c in &cands {
        let full: Vec<String> = c.pre.iter().cloned().chain(args.iter().cloned()).chain(c.post.iter().cloned()).collect();
        let st = run_step(stop, &c.cmd, &full, dir, timeout, !lang.compiled, &c.env);
        if st.missing {
            continue;
        }
        first = Some((st, c.label.clone()));
        break;
    }
    let Some((first, tool)) = first else {
        let msg = if source == "bundled" {
            let name = flowriter_core::toolchain::for_lang(lang.id).map(|k| k.name).unwrap_or(lang.id);
            format!("尚未下載「{name}」。請到 設定 → 程式碼執行 下載，或把來源改成「本機」。")
        } else {
            format!("找不到 {}。{}（也可到 設定 → 程式碼執行 下載免安裝版）", lang.tools[0], lang.hint)
        };
        return result(t0, "missing", json!([]), Some(msg), None, false);
    };
    if !lang.compiled {
        let status = if first.stopped { "stopped" } else if first.timed_out { "timeout" } else if first.ok { "ok" } else { "error" };
        let msg = if first.timed_out { Some(format!("超過 {} 秒（含啟動），已強制中止", RUN_TIMEOUT_MS / 1000)) } else if first.truncated { Some("輸出過多，已中止".into()) } else { None };
        return result(t0, status, lines_json(&first.out), msg, Some(first.code), first.truncated);
    }
    if first.stopped {
        return result(t0, "stopped", json!([]), None, None, false);
    }
    if first.timed_out {
        return result(t0, "timeout", json!([]), Some(format!("編譯超過 {} 秒，已中止", COMPILE_TIMEOUT_MS / 1000)), None, false);
    }
    if !first.ok {
        return result(t0, "error", lines_json(&first.out), Some(format!("編譯失敗（{tool}）")), Some(first.code), false);
    }
    let run = run_step(stop, &e_path(&exe), &[], dir, RUN_TIMEOUT_MS, true, &[]);
    if run.missing {
        return result(t0, "error", json!([]), Some("編譯後找不到可執行檔".into()), None, false);
    }
    let status = if run.stopped { "stopped" } else if run.timed_out { "timeout" } else if run.ok { "ok" } else { "error" };
    let msg = if run.timed_out { Some(format!("超過 {} 秒，已強制中止", RUN_TIMEOUT_MS / 1000)) } else if run.truncated { Some("輸出過多，已中止".into()) } else { None };
    result(t0, status, lines_json(&run.out), msg, Some(run.code), run.truncated)
}

fn e_path(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

#[tauri::command]
pub async fn native_run(app: tauri::AppHandle, st: tauri::State<'_, NativeActive>, id: String, lang: String, code: String, source: Option<String>) -> Result<Value, ()> {
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut m = st.0.lock().unwrap();
        if m.contains_key(&id) {
            return Ok(json!({ "status": "blocked", "lines": [], "message": "這段程式碼正在執行中", "truncated": false, "ms": 0 }));
        }
        m.insert(id.clone(), stop.clone());
    }
    let r = tauri::async_runtime::spawn_blocking(move || run(stop, &lang, &code, Some(crate::toolchain::root(&app)), source.as_deref().unwrap_or("auto"))).await.map_err(|_| ());
    st.0.lock().unwrap().remove(&id);
    r
}

#[tauri::command]
pub fn native_stop(st: tauri::State<NativeActive>, id: String) {
    if let Some(f) = st.0.lock().unwrap().get(&id) {
        f.store(true, Ordering::SeqCst);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lang(id: &str) -> &'static Lang {
        find_lang(id).unwrap()
    }

    #[test]
    fn all_rules_compile() {
        for l in LANGS {
            for r in COMMON.iter().chain(lang_rules(l.id).iter()) {
                compile_rule(r).unwrap_or_else(|e| panic!("{} {}: {e}", l.id, r.0));
            }
        }
    }

    #[test]
    fn blocks_and_allows() {
        assert!(!blocked(lang("c"), "#include <stdlib.h>\nint main(){ system(\"ls\"); }").unwrap().is_empty());
        assert!(blocked(lang("c"), "#include <stdio.h>\nint main(){ printf(\"hi\"); return 0; }").unwrap().is_empty());
        assert!(blocked(lang("rust"), "fn main(){ println!(\"hi\"); }").unwrap().is_empty());
        assert!(!blocked(lang("rust"), "use std::process::Command;").unwrap().is_empty());
        assert!(blocked(lang("ruby"), "require 'json'\nputs 1").unwrap().is_empty());
        assert!(!blocked(lang("ruby"), "require 'socket'").unwrap().is_empty());
        assert!(!blocked(lang("go"), "import \"os/exec\"").unwrap().is_empty());
        assert!(!blocked(lang("lua"), "os.execute('x')").unwrap().is_empty());
        assert!(!blocked(lang("c"), "sudo something").unwrap().is_empty());
    }

    #[test]
    fn language_tags() {
        assert_eq!(find_lang("C++").unwrap().id, "cpp");
        assert_eq!(find_lang(" RS ").unwrap().id, "rust");
        assert!(find_lang("python").is_none());
    }
}
