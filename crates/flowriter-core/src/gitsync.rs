//! Git 同步。對應 `src/main/gitSync.ts` 與 `src/shared/gitSync.ts`。
//! 只用「參數陣列」呼叫系統 git（不經 shell）、不強制推送、不碰密碼；實際執行外部程式由外殼實作 `Git` trait，
//! 這裡的流程與中文訊息都可以用假的 git 測試。

use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Out {
    pub ok: bool,
    pub out: String,
}

impl Out {
    pub fn ok(s: &str) -> Self {
        Self { ok: true, out: s.into() }
    }
    pub fn fail(s: &str) -> Self {
        Self { ok: false, out: s.into() }
    }
}

/// 執行 `git <args>`（cwd 為工作目錄）。找不到 git 要回 `Out { ok: false, out: "NO_GIT" }`。
pub trait Git {
    fn run(&self, cwd: &str, args: &[&str], timeout_secs: u64) -> Out;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    pub path: String,
    pub status: String,
}

/// 解析 `git status --porcelain=v1 -z`
pub fn parse_porcelain(out: &str) -> Vec<Change> {
    let parts: Vec<&str> = out.split('\0').filter(|s| !s.is_empty()).collect();
    let mut res = Vec::new();
    let mut i = 0;
    while i < parts.len() {
        let p: Vec<char> = parts[i].chars().collect();
        if p.len() >= 4 {
            let status: String = p[..2].iter().collect();
            res.push(Change { path: p[3..].iter().collect(), status: status.clone() });
            if matches!(status.chars().next(), Some('R') | Some('C')) {
                i += 1; // 改名：下一段是舊路徑
            }
        }
        i += 1;
    }
    res
}

fn ends_ci(s: &str, suffixes: &[&str]) -> bool {
    let l = s.to_lowercase();
    suffixes.iter().any(|x| l.ends_with(x))
}

/// 「只提交文件與圖片」要納入的檔案
pub fn is_doc_path(p: &str) -> bool {
    let q = p.replace('\\', "/");
    let comps: Vec<&str> = q.split('/').collect();
    if comps.contains(&".git") {
        return false;
    }
    if ends_ci(&q, &[".inkwell", ".flowbak", ".bak"]) {
        return false;
    }
    if comps.last().map(|c| c.to_lowercase().starts_with(".inkwell")).unwrap_or(false) {
        return false;
    }
    let doc = ends_ci(&q, &[".md", ".markdown", ".mdx", ".txt"]);
    let img = ends_ci(&q, &[".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif"]);
    let assets = comps.len() > 1 && comps[..comps.len() - 1].contains(&"assets");
    doc || img || assets
}

/// 遠端位址：只接受 https、ssh、git@host:path；不可以以 - 開頭
pub fn valid_remote(u: &str) -> bool {
    let s = u.trim();
    if s.is_empty() || s.starts_with('-') || s.chars().any(char::is_whitespace) {
        return false;
    }
    let lower = s.to_lowercase();
    for scheme in ["https://", "ssh://"] {
        if let Some(rest) = lower.strip_prefix(scheme) {
            return match rest.find('/') {
                Some(i) => i > 0 && i + 1 < rest.len(),
                None => false,
            };
        }
    }
    // user@host:path
    let word = |c: char| c.is_alphanumeric() || c == '_' || c == '.' || c == '-';
    match (s.find('@'), s.find(':')) {
        (Some(a), Some(c)) if a > 0 && c > a + 1 && c + 1 < s.len() => s[..a].chars().all(word) && s[a + 1..c].chars().all(word),
        _ => false,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Status {
    pub git_ok: bool,
    pub is_repo: bool,
    pub root: String,
    pub branch: String,
    pub remote: String,
    pub changes: Vec<Change>,
    pub ahead: u32,
    pub error: Option<String>,
}

fn is_dir(d: &str) -> bool {
    !d.is_empty() && Path::new(d).is_dir()
}

const NO_DIR: &str = "資料夾不存在";

pub fn status(g: &dyn Git, dir: &str) -> Status {
    let base = Status { git_ok: true, ..Default::default() };
    if !is_dir(dir) {
        return Status { error: Some(NO_DIR.into()), ..base };
    }
    let v = g.run(dir, &["--version"], 10);
    if !v.ok {
        let msg = if v.out == "NO_GIT" { "找不到 git：請先安裝 Git for Windows（https://git-scm.com）".to_string() } else { v.out };
        return Status { git_ok: false, error: Some(msg), ..base };
    }
    let top = g.run(dir, &["rev-parse", "--show-toplevel"], 10);
    if !top.ok {
        return base;
    }
    let root = top.out.lines().next().unwrap_or("").trim().to_string();
    let br = g.run(&root, &["rev-parse", "--abbrev-ref", "HEAD"], 10);
    let rem = g.run(&root, &["remote", "get-url", "origin"], 10);
    let st = g.run(&root, &["status", "--porcelain=v1", "-z", "-uall"], 30);
    let ah = g.run(&root, &["rev-list", "--count", "@{u}..HEAD"], 10);
    Status {
        git_ok: true,
        is_repo: true,
        root,
        branch: if br.ok { br.out.trim().into() } else { String::new() },
        remote: if rem.ok { rem.out.trim().into() } else { String::new() },
        changes: if st.ok { parse_porcelain(&st.out) } else { Vec::new() },
        ahead: if ah.ok { ah.out.trim().parse().unwrap_or(0) } else { 0 },
        error: None,
    }
}

pub fn init(g: &dyn Git, dir: &str) -> Out {
    if !is_dir(dir) {
        return Out::fail(NO_DIR);
    }
    g.run(dir, &["init"], 120)
}

pub fn set_remote(g: &dyn Git, root: &str, url: &str) -> Out {
    if !is_dir(root) {
        return Out::fail(NO_DIR);
    }
    if !valid_remote(url) {
        return Out::fail("遠端位址格式不正確（需要 https://…、ssh://… 或 git@主機:路徑）");
    }
    let has = g.run(root, &["remote", "get-url", "origin"], 10);
    let verb = if has.ok { "set-url" } else { "add" };
    g.run(root, &["remote", verb, "origin", url.trim()], 10)
}

/// 只允許快轉：有分歧時不自動合併
pub fn pull(g: &dyn Git, root: &str) -> Out {
    if !is_dir(root) {
        return Out::fail(NO_DIR);
    }
    g.run(root, &["pull", "--ff-only"], 120)
}

/// 提交並推送。only_docs：只納入文件與圖片
pub fn sync(g: &dyn Git, root: &str, message: &str, only_docs: bool) -> Out {
    if !is_dir(root) {
        return Out::fail(NO_DIR);
    }
    let trimmed: String = message.trim().chars().take(300).collect();
    let msg = if trimmed.is_empty() { "更新文件".to_string() } else { trimmed };
    let mut log: Vec<String> = Vec::new();
    let st = g.run(root, &["status", "--porcelain=v1", "-z", "-uall"], 30);
    if !st.ok {
        return st;
    }
    let changes: Vec<Change> = parse_porcelain(&st.out).into_iter().filter(|c| !only_docs || is_doc_path(&c.path)).collect();
    if !changes.is_empty() {
        let paths: Vec<&str> = changes.iter().map(|c| c.path.as_str()).collect();
        for chunk in paths.chunks(100) {
            let mut args = vec!["add", "-A", "--"];
            args.extend(chunk);
            let a = g.run(root, &args, 120);
            if !a.ok {
                return a;
            }
        }
        let c = g.run(root, &["commit", "-m", &msg, "--no-verify"], 120);
        if !c.ok {
            let l = c.out.to_lowercase();
            let need_id = l.contains("user.name") || l.contains("user.email") || l.contains("identity");
            return Out { ok: false, out: if need_id { format!("{}\n\n請先設定提交者：git config --global user.name \"你的名字\"、git config --global user.email \"你的信箱\"", c.out) } else { c.out } };
        }
        log.push(c.out.lines().next().unwrap_or("").to_string());
    } else {
        log.push("沒有需要提交的變更".into());
    }
    let p = g.run(root, &["push", "-u", "origin", "HEAD"], 120);
    log.push(p.out.clone());
    if !p.ok {
        return Out { ok: false, out: format!("{}\n\n（若被拒絕，多半是遠端有新內容：先按「拉取」，再重試。程式不會強制推送。）", log.join("\n")) };
    }
    Out { ok: true, out: log.join("\n") }
}

/// 預設提交訊息：更新文件 YYYY-MM-DD HH:MM（呼叫端給本地時間各欄位）
pub fn default_commit_message(y: i64, mo: u32, d: u32, h: u32, mi: u32) -> String {
    format!("更新文件 {y:04}-{mo:02}-{d:02} {h:02}:{mi:02}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct Fake {
        calls: RefCell<Vec<String>>,
        script: Box<dyn Fn(&[&str]) -> Out>,
    }
    impl Git for Fake {
        fn run(&self, _cwd: &str, args: &[&str], _t: u64) -> Out {
            self.calls.borrow_mut().push(args.join(" "));
            (self.script)(args)
        }
    }
    fn fake(f: impl Fn(&[&str]) -> Out + 'static) -> Fake {
        Fake { calls: RefCell::new(vec![]), script: Box::new(f) }
    }
    fn here() -> String {
        std::env::temp_dir().to_string_lossy().into_owned()
    }

    #[test]
    fn porcelain_with_renames() {
        let v = parse_porcelain(" M a.md\0?? 新 檔.md\0R  b.md\0old.md\0A  c.txt\0");
        assert_eq!(v.iter().map(|c| (c.status.as_str(), c.path.as_str())).collect::<Vec<_>>(), vec![(" M", "a.md"), ("??", "新 檔.md"), ("R ", "b.md"), ("A ", "c.txt")]);
        assert!(parse_porcelain("").is_empty());
    }

    #[test]
    fn doc_paths() {
        for (p, ok) in [("a.md", true), ("x/B.MARKDOWN", true), ("p.PNG", true), ("assets/data.bin", true), ("sub\\assets\\x.pdf", true), (".git/config.md", false), ("n.md.inkwell", false), (".inkwell-notes.json", false), ("a/.inkwell/refs.json", false), ("b.flowbak", false), ("x.bak", false), ("run.exe", false), ("assets", false), ("myassets/x.bin", false)] {
            assert_eq!(is_doc_path(p), ok, "{p}");
        }
    }

    #[test]
    fn remotes() {
        for (u, ok) in [("https://github.com/a/b.git", true), ("HTTPS://x.io/p", true), ("ssh://git@h/a/b", true), ("git@github.com:a/b.git", true), (" https://g.com/a ", true), ("-oProxy=x", false), ("https://g.com", false), ("https://g.com/", false), ("https:///a", false), ("http://g.com/a", false), ("a b", false), ("", false), ("git@host:", false), ("@h:p", false), ("file:///x", false)] {
            assert_eq!(valid_remote(u), ok, "{u}");
        }
    }

    #[test]
    fn status_flow() {
        let g = fake(|a| match a[0] {
            "--version" => Out::ok("git version 2"),
            "rev-parse" if a[1] == "--show-toplevel" => Out::ok("/repo\n"),
            "rev-parse" => Out::ok("main\n"),
            "remote" => Out::ok("https://g.com/a\n"),
            "status" => Out::ok(" M a.md\0"),
            "rev-list" => Out::ok("3\n"),
            _ => Out::fail("?"),
        });
        let s = status(&g, &here());
        assert_eq!((s.is_repo, s.root.as_str(), s.branch.as_str(), s.remote.as_str(), s.ahead, s.changes.len()), (true, "/repo", "main", "https://g.com/a", 3, 1));
        assert_eq!(status(&g, "/no/such/dir/xyz").error.as_deref(), Some("資料夾不存在"));
        let nogit = fake(|_| Out::fail("NO_GIT"));
        let s = status(&nogit, &here());
        assert!(!s.git_ok);
        assert!(s.error.unwrap().starts_with("找不到 git"));
        let norepo = fake(|a| if a[0] == "--version" { Out::ok("v") } else { Out::fail("fatal") });
        let s = status(&norepo, &here());
        assert!(s.git_ok && !s.is_repo);
        let noup = fake(|a| match a[0] {
            "--version" => Out::ok("v"),
            "rev-parse" if a[1] == "--show-toplevel" => Out::ok("/r"),
            "rev-list" => Out::fail("no upstream"),
            _ => Out::fail("x"),
        });
        assert_eq!(status(&noup, &here()).ahead, 0);
    }

    #[test]
    fn remote_add_or_set() {
        let g = fake(|a| if a[1] == "get-url" { Out::fail("none") } else { Out::ok("") });
        assert!(set_remote(&g, &here(), "https://g.com/a").ok);
        assert_eq!(g.calls.borrow().last().unwrap(), "remote add origin https://g.com/a");
        let g = fake(|_| Out::ok(""));
        set_remote(&g, &here(), "  git@h:a/b ");
        assert_eq!(g.calls.borrow().last().unwrap(), "remote set-url origin git@h:a/b");
        let r = set_remote(&g, &here(), "-x");
        assert!(!r.ok && r.out.starts_with("遠端位址格式不正確"));
        assert_eq!(pull(&g, &here()).ok, true);
        assert_eq!(g.calls.borrow().last().unwrap(), "pull --ff-only");
    }

    #[test]
    fn sync_commits_filters_and_pushes() {
        let g = fake(|a| match a[0] {
            "status" => Out::ok(" M a.md\0?? b.exe\0?? assets/p.bin\0"),
            "commit" => Out::ok("[main abc] msg\n 2 files changed"),
            "push" => Out::ok("pushed"),
            _ => Out::ok(""),
        });
        let r = sync(&g, &here(), "  ", true);
        assert!(r.ok);
        assert_eq!(r.out, "[main abc] msg\npushed");
        let calls = g.calls.borrow();
        assert_eq!(calls[1], "add -A -- a.md assets/p.bin");
        assert_eq!(calls[2], "commit -m 更新文件 --no-verify");
        assert_eq!(calls[3], "push -u origin HEAD");
    }

    #[test]
    fn sync_failure_paths() {
        let nochange = fake(|a| if a[0] == "status" { Out::ok("") } else { Out::ok("Everything up-to-date") });
        assert_eq!(sync(&nochange, &here(), "m", false).out, "沒有需要提交的變更\nEverything up-to-date");
        let noid = fake(|a| match a[0] {
            "status" => Out::ok(" M a.md\0"),
            "commit" => Out::fail("Author identity unknown"),
            _ => Out::ok(""),
        });
        let r = sync(&noid, &here(), "m", false);
        assert!(!r.ok && r.out.contains("請先設定提交者"));
        let rej = fake(|a| match a[0] {
            "status" => Out::ok(""),
            "push" => Out::fail("! [rejected]"),
            _ => Out::ok(""),
        });
        let r = sync(&rej, &here(), "m", false);
        assert!(!r.ok && r.out.contains("先按「拉取」") && r.out.contains("[rejected]"));
        let badadd = fake(|a| match a[0] {
            "status" => Out::ok(" M a.md\0"),
            "add" => Out::fail("add failed"),
            _ => Out::ok(""),
        });
        assert_eq!(sync(&badadd, &here(), "m", false), Out::fail("add failed"));
        // 超過 100 個檔案要分批
        let many: String = (0..250).map(|i| format!(" M f{i}.md\0")).collect();
        let g = fake(move |a| if a[0] == "status" { Out::ok(&many) } else { Out::ok("") });
        sync(&g, &here(), "m", false);
        assert_eq!(g.calls.borrow().iter().filter(|c| c.starts_with("add")).count(), 3);
        assert_eq!(sync(&g, "/no/such/xyz", "m", false).out, "資料夾不存在");
        assert_eq!(default_commit_message(2026, 1, 5, 9, 7), "更新文件 2026-01-05 09:07");
    }
}
