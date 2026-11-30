//! 筆記之間的連結關係圖（唯讀掃描資料夾）。對應 `src/shared/linkGraph.ts` 與 `src/main/linkGraphMain.ts`。
//! 不依賴正規表示式套件：fenced code／行內 code 的剝除、`[[wiki]]`、`[文字](相對.md)` 都是手寫掃描，
//! 行為與原本的 regex 對齊（見測試，含 Electron 版測試的同一組案例）。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GNode {
    pub id: String,
    pub label: String,
    pub path: Option<String>,
    pub ghost: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GEdge {
    pub s: String,
    pub t: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct LinkGraph {
    pub nodes: Vec<GNode>,
    pub edges: Vec<GEdge>,
    pub truncated: bool,
}

fn norm(p: &str) -> String {
    p.replace('\\', "/")
}

fn strip_md_ext(s: &str) -> String {
    let l = s.to_lowercase();
    for e in [".markdown", ".mdx", ".md"] {
        if l.ends_with(e) {
            return s[..s.len() - e.len()].to_string();
        }
    }
    s.to_string()
}

fn stem_of(p: &str) -> String {
    strip_md_ext(norm(p).rsplit('/').next().unwrap_or(""))
}

/// 去掉 fenced code block 與行內 code（其中的連結不算）
pub fn strip_code(md: &str) -> String {
    let lines: Vec<&str> = md.split('\n').collect();
    let mut kept: Vec<String> = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        let indent_len = line.len() - line.trim_start_matches([' ', '\t']).len();
        let (indent, rest) = line.split_at(indent_len);
        let fence_ch = rest.chars().next().filter(|c| *c == '`' || *c == '~');
        if let Some(ch) = fence_ch {
            let n = rest.chars().take_while(|c| *c == ch).count();
            if n >= 3 {
                let fence = ch.to_string().repeat(n);
                let prefix = format!("{indent}{fence}");
                if let Some(off) = lines[i + 1..].iter().position(|l| l.starts_with(&prefix)) {
                    kept.push(String::new());
                    i += off + 2;
                    continue;
                }
            }
        }
        kept.push(line.to_string());
        i += 1;
    }
    strip_inline_code(&kept.join("\n"))
}

fn strip_inline_code(s: &str) -> String {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < c.len() {
        if c[i] == '`' {
            let mut j = i + 1;
            while j < c.len() && c[j] != '`' && c[j] != '\n' {
                j += 1;
            }
            if j < c.len() && c[j] == '`' {
                i = j + 1;
                continue;
            }
        }
        out.push(c[i]);
        i += 1;
    }
    out
}

pub fn extract_wiki_links(md: &str) -> Vec<String> {
    let c: Vec<char> = strip_code(md).chars().collect();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 < c.len() {
        if c[i] == '[' && c[i + 1] == '[' {
            let mut j = i + 2;
            while j < c.len() && !matches!(c[j], '[' | ']' | '\n') {
                j += 1;
            }
            let len = j - (i + 2);
            if (1..=120).contains(&len) && j + 1 < c.len() && c[j] == ']' && c[j + 1] == ']' {
                let inner: String = c[i + 2..j].iter().collect();
                let name = inner.split('|').next().unwrap_or("").split('#').next().unwrap_or("").trim().to_string();
                if !name.is_empty() && seen.insert(name.clone()) {
                    out.push(name);
                }
                i = j + 2;
                continue;
            }
        }
        i += 1;
    }
    out
}

fn has_scheme(u: &str) -> bool {
    let mut it = u.chars();
    if !it.next().map(|c| c.is_ascii_alphabetic()).unwrap_or(false) {
        return false;
    }
    for c in it {
        if c == ':' {
            return true;
        }
        if !(c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-')) {
            return false;
        }
    }
    false
}

/// JS `decodeURI`：不解碼保留字元（`;/?:@&=+$,#`），格式錯誤時整個保持原樣
pub fn decode_uri(s: &str) -> String {
    let b = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = |x: u8| (x as char).to_digit(16);
            let v = match (b.get(i + 1).and_then(|x| hex(*x)), b.get(i + 2).and_then(|x| hex(*x))) {
                (Some(h), Some(l)) => (h * 16 + l) as u8,
                _ => return s.to_string(),
            };
            if v < 0x80 && b";/?:@&=+$,#".contains(&v) {
                out.extend_from_slice(&b[i..i + 3]);
            } else {
                out.push(v);
            }
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| s.to_string())
}

fn is_md_name(u: &str) -> bool {
    let l = u.to_lowercase();
    [".md", ".markdown", ".mdx"].iter().any(|e| l.ends_with(e) && l.len() > e.len())
}

/// `[文字](相對路徑.md)`：只取指向 Markdown 檔的相對連結
pub fn extract_md_links(md: &str) -> Vec<String> {
    let c: Vec<char> = strip_code(md).chars().collect();
    let ws = |ch: char| ch.is_whitespace();
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    let mut i = 0;
    while i < c.len() {
        if c[i] == '[' && !(i > 0 && c[i - 1] == '!') {
            let mut j = i + 1;
            while j < c.len() && c[j] != ']' {
                j += 1;
            }
            if j + 1 < c.len() && c[j + 1] == '(' {
                if let Some((url, end)) = parse_target(&c, j + 2, ws) {
                    if !(has_scheme(&url) && !url.to_lowercase().starts_with("file:")) {
                        let d = decode_uri(&url);
                        if seen.insert(d.clone()) {
                            out.push(d);
                        }
                    }
                    i = end;
                    continue;
                }
            }
        }
        i += 1;
    }
    out
}

/// 從 `(` 之後解析 `\s*<?url(#frag)?>?(\s+"title")?\s*)`，成功回傳 (url, 結束位置)
fn parse_target(c: &[char], mut k: usize, ws: impl Fn(char) -> bool) -> Option<(String, usize)> {
    while k < c.len() && ws(c[k]) {
        k += 1;
    }
    if k < c.len() && c[k] == '<' {
        k += 1;
    }
    let start = k;
    while k < c.len() && !matches!(c[k], ')' | '>' | '#') && !ws(c[k]) {
        k += 1;
    }
    let url: String = c[start..k].iter().collect();
    if !is_md_name(&url) {
        return None;
    }
    if k < c.len() && c[k] == '#' {
        k += 1;
        while k < c.len() && !matches!(c[k], ')' | '>') && !ws(c[k]) {
            k += 1;
        }
    }
    if k < c.len() && c[k] == '>' {
        k += 1;
    }
    // 可選的 "標題"
    let mut m = k;
    while m < c.len() && ws(c[m]) {
        m += 1;
    }
    if m > k && m < c.len() && c[m] == '"' {
        let mut q = m + 1;
        while q < c.len() && c[q] != '"' {
            q += 1;
        }
        if q < c.len() {
            k = q + 1;
        }
    }
    while k < c.len() && ws(c[k]) {
        k += 1;
    }
    (k < c.len() && c[k] == ')').then(|| (url, k + 1))
}

/// 以 from_path 所在資料夾為基準解析相對路徑，回傳正規化（斜線、不含 . 與 ..）路徑
pub fn resolve_rel(from_path: &str, rel: &str) -> String {
    let mut parts: Vec<String> = norm(from_path).split('/').map(String::from).collect();
    parts.pop();
    let r = norm(rel);
    let lower = r.to_lowercase();
    let r = if lower.starts_with("file:///") {
        r[8..].to_string()
    } else if lower.starts_with("file://") {
        r[7..].to_string()
    } else {
        r
    };
    for seg in r.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s.to_string()),
        }
    }
    parts.join("/")
}

pub struct SrcFile {
    pub path: String,
    pub content: String,
}

pub fn build_graph(files: &[SrcFile], max_nodes: usize) -> LinkGraph {
    let mut by_path: HashMap<String, &str> = HashMap::new();
    let mut by_stem: HashMap<String, &str> = HashMap::new();
    for f in files {
        by_path.insert(norm(&f.path).to_lowercase(), &f.path);
        let k = stem_of(&f.path).to_lowercase();
        let shorter = by_stem.get(&k).map(|cur| norm(&f.path).chars().count() < norm(cur).chars().count()).unwrap_or(true);
        if shorter {
            by_stem.insert(k, &f.path);
        }
    }
    let mut nodes: Vec<GNode> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    let mut edge_set: HashSet<(String, String)> = HashSet::new();
    let mut edges: Vec<GEdge> = Vec::new();

    fn ensure(nodes: &mut Vec<GNode>, index: &mut HashMap<String, usize>, path: &str) {
        if !index.contains_key(path) {
            index.insert(path.to_string(), nodes.len());
            nodes.push(GNode { id: path.to_string(), label: stem_of(path), path: Some(path.to_string()), ghost: false });
        }
    }
    let mut add = |edges: &mut Vec<GEdge>, s: &str, t: &str| {
        if s != t && edge_set.insert((s.to_string(), t.to_string())) {
            edges.push(GEdge { s: s.to_string(), t: t.to_string() });
        }
    };

    for f in files {
        ensure(&mut nodes, &mut index, &f.path);
        for name in extract_wiki_links(&f.content) {
            let last = strip_md_ext(name.rsplit('/').next().unwrap_or(""));
            if let Some(hit) = by_stem.get(&last.to_lowercase()) {
                ensure(&mut nodes, &mut index, hit);
                add(&mut edges, &f.path, hit);
            } else {
                let id = format!("ghost:{}", last.to_lowercase());
                if !index.contains_key(&id) {
                    index.insert(id.clone(), nodes.len());
                    nodes.push(GNode { id: id.clone(), label: last, path: None, ghost: true });
                }
                add(&mut edges, &f.path, &id);
            }
        }
        for rel in extract_md_links(&f.content) {
            if let Some(hit) = by_path.get(&resolve_rel(&f.path, &rel).to_lowercase()) {
                ensure(&mut nodes, &mut index, hit);
                add(&mut edges, &f.path, hit);
            }
        }
    }

    let mut truncated = false;
    if nodes.len() > max_nodes {
        let mut deg: HashMap<&str, usize> = HashMap::new();
        for e in &edges {
            *deg.entry(&e.s).or_insert(0) += 1;
            *deg.entry(&e.t).or_insert(0) += 1;
        }
        let mut sorted = nodes.clone();
        sorted.sort_by(|a, b| deg.get(b.id.as_str()).unwrap_or(&0).cmp(deg.get(a.id.as_str()).unwrap_or(&0)));
        sorted.truncate(max_nodes);
        nodes = sorted;
        truncated = true;
    }
    let keep: HashSet<&str> = nodes.iter().map(|n| n.id.as_str()).collect();
    let edges = edges.into_iter().filter(|e| keep.contains(e.s.as_str()) && keep.contains(e.t.as_str())).collect();
    LinkGraph { nodes, edges, truncated }
}

const SKIP: [&str; 5] = ["node_modules", ".git", "assets", ".obsidian", ".trash"];

fn collect(dir: &Path, out: &mut Vec<String>, depth: usize) {
    if depth > 8 || out.len() >= 3000 {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut ents: Vec<_> = rd.flatten().collect();
    ents.sort_by_key(|e| e.file_name());
    for e in ents {
        let name = e.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') || SKIP.contains(&name.as_str()) {
            continue;
        }
        let p = e.path();
        if p.is_dir() {
            collect(&p, out, depth + 1);
        } else if is_md_name(&name) {
            out.push(p.to_string_lossy().into_owned());
        }
    }
}

/// 掃描資料夾裡的 Markdown（唯讀；單檔超過 2MB 略過），回傳關係圖與讀到的檔案數
pub fn scan_folder(folder: &str) -> (LinkGraph, usize) {
    let mut paths = Vec::new();
    collect(Path::new(folder), &mut paths, 0);
    let mut files = Vec::new();
    for p in paths {
        let Ok(md) = fs::metadata(&p) else { continue };
        if md.len() > 2 * 1024 * 1024 {
            continue;
        }
        if let Ok(bytes) = fs::read(&p) {
            files.push(SrcFile { path: p, content: String::from_utf8_lossy(&bytes).into_owned() });
        }
    }
    (build_graph(&files, 800), files.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f(p: &str, c: &str) -> SrcFile {
        SrcFile { path: p.into(), content: c.into() }
    }

    #[test]
    fn wikilinks_ignore_code_and_aliases() {
        let md = "a [[B|alias]] [[C#h]] `[[no]]`\n```\n[[also no]]\n```\n[[B]]";
        assert_eq!(extract_wiki_links(md), vec!["B", "C"]);
        assert_eq!(extract_wiki_links("[[ ]] [[]] [[a\nb]] [[x[y]] [[ok]]"), vec!["ok"]);
        assert_eq!(extract_wiki_links("  ~~~\n[[in]]\n  ~~~~\n[[out]]"), vec!["out"]);
        assert_eq!(extract_wiki_links("```\n[[unclosed]]"), vec!["unclosed"], "沒有結尾的 fence 不算程式碼區塊");
        assert_eq!(extract_wiki_links(&format!("[[{}]]", "長".repeat(121))), Vec::<String>::new());
    }

    #[test]
    fn md_links_relative_only() {
        let md = "[x](a/b.md#s) [y](https://x.com/z.md) ![i](p.md) [z](../up.markdown) [w](doc.txt)";
        assert_eq!(extract_md_links(md), vec!["a/b.md", "../up.markdown"]);
        assert_eq!(extract_md_links("[a](<sp.md> \"標題\") [b]( c.mdx ) [d](C:/x.md) [e](file:///n/f.md) [f](%E7%AD%86.md) [g](a%2Fb.md) [h](.md)"), vec!["sp.md", "c.mdx", "file:///n/f.md", "筆.md", "a%2Fb.md"]);
        assert_eq!(extract_md_links("`[c](code.md)` [ok](ok.MD)"), vec!["ok.MD"]);
    }

    #[test]
    fn resolves_paths() {
        assert_eq!(resolve_rel("/n/a/x.md", "../b/y.md"), "/n/b/y.md");
        assert_eq!(resolve_rel("C:\\n\\x.md", "./y.md"), "C:/n/y.md");
        assert_eq!(resolve_rel("/n/x.md", "file:///n/z.md"), "/n/n/z.md", "與原本 JS 行為一致：file:// 前綴只是剝掉，仍相對於目前資料夾");
        assert_eq!(decode_uri("%ZZ.md"), "%ZZ.md");
        assert_eq!(decode_uri("%FF.md"), "%FF.md");
    }

    #[test]
    fn nodes_edges_ghosts() {
        let g = build_graph(&[f("/n/A.md", "[[B]] [[Missing]] [c](sub/C.md)"), f("/n/B.md", "[[a]]"), f("/n/sub/C.md", "hi")], 800);
        let mut labels: Vec<&str> = g.nodes.iter().map(|n| n.label.as_str()).collect();
        labels.sort();
        assert_eq!(labels, vec!["A", "B", "C", "Missing"]);
        assert!(g.nodes.iter().find(|n| n.label == "Missing").unwrap().ghost);
        assert_eq!(g.edges.len(), 4);
        assert!(g.edges.contains(&GEdge { s: "/n/B.md".into(), t: "/n/A.md".into() }));
        assert_eq!(g.nodes[0].id, "/n/A.md", "節點依出現順序");
        // 自連、重複連結不產生邊
        let g = build_graph(&[f("/a.md", "[[a]] [[b]] [[b]] [x](b.md)"), f("/b.md", "")], 800);
        assert_eq!(g.edges.len(), 1);
        // 同名取較短路徑
        let g = build_graph(&[f("/x.md", "[[dup]]"), f("/deep/er/dup.md", ""), f("/dup.md", "")], 800);
        assert!(g.edges.contains(&GEdge { s: "/x.md".into(), t: "/dup.md".into() }));
    }

    #[test]
    fn truncation_keeps_most_linked() {
        let mut files = vec![f("/h.md", "[[a]] [[b]] [[c]]")];
        for s in ["a", "b", "c", "lonely"] {
            files.push(f(&format!("/{s}.md"), ""));
        }
        let g = build_graph(&files, 3);
        assert!(g.truncated);
        assert_eq!(g.nodes.len(), 3);
        assert!(g.nodes.iter().any(|n| n.label == "h"));
        assert!(g.edges.iter().all(|e| g.nodes.iter().any(|n| n.id == e.s) && g.nodes.iter().any(|n| n.id == e.t)));
    }

    #[test]
    fn scans_folder_read_only() {
        let d = std::env::temp_dir().join(format!("fwgraph-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        for sub in ["sub", "assets", ".obsidian", "node_modules"] {
            fs::create_dir_all(d.join(sub)).unwrap();
        }
        fs::write(d.join("A.md"), "[[B]]").unwrap();
        fs::write(d.join("sub/B.md"), "[a](../A.md)").unwrap();
        for hidden in ["assets/x.md", ".obsidian/y.md", "node_modules/z.md", ".dot.md", "n.txt"] {
            fs::write(d.join(hidden), "[[A]]").unwrap();
        }
        let (g, n) = scan_folder(d.to_str().unwrap());
        assert_eq!(n, 2);
        assert_eq!(g.nodes.len(), 2);
        assert_eq!(g.edges.len(), 2);
        assert_eq!(scan_folder("/no/such/dir").1, 0);
    }
}
