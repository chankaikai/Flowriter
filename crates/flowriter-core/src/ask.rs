//! 「問本機文件」：用一句白話（「去年的預算是怎麼決定的？」）在資料夾裡的 Markdown 中找最相關的段落。
//! 不連網、不用大模型：把問句拆成關鍵詞（中文用雙字詞），對所有段落做 BM25 排名，標題命中加權。
//! 只依賴標準庫，結果可重現、可測試。

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

#[derive(Debug, Clone, PartialEq)]
pub struct Passage {
    pub path: String,
    pub name: String,
    /// 段落所在的最近標題（沒有就空字串）
    pub heading: String,
    pub line: usize,
    pub score: f64,
    pub text: String,
    /// 命中的關鍵詞，給前端標亮
    pub terms: Vec<String>,
}

/// 問句裡不帶資訊的字詞，先換成空白再切詞（長的在前，避免「什麼」被拆成「什」「麼」）
const STOP_ZH: &[&str] = &[
    "是什麼", "什麼", "怎麼樣", "怎麼", "如何", "為什麼", "為何", "有沒有", "是不是", "能不能", "可不可以", "請問", "幫我", "給我", "告訴我", "找一下", "找出", "找找", "之前", "以前", "上次", "曾經", "關於", "有關", "我寫過", "我寫的", "我的", "我們", "哪裡", "哪個", "哪些", "哪篇", "的話", "一下", "一些", "是否", "嗎", "呢", "吧", "啊", "呀", "了", "的", "是", "在", "有", "和", "與", "及", "跟", "我", "你", "他", "她", "它", "這", "那", "個", "把", "被", "就", "都", "也", "還", "要", "會", "能", "可", "請", "寫過", "提到", "說過", "記錄", "紀錄",
    "什么", "怎么", "为什么", "请问", "帮我", "给我", "告诉我", "之前", "关于", "哪里", "哪个", "哪些", "写过", "写的", "提到", "说过",
];
const STOP_EN: &[&str] = &["the", "a", "an", "of", "to", "in", "on", "for", "and", "or", "is", "are", "was", "were", "what", "which", "who", "how", "why", "when", "where", "did", "do", "does", "i", "my", "me", "about", "with", "that", "this", "it", "be", "have", "has", "had", "find", "show", "tell"];

fn is_cjk(c: char) -> bool {
    matches!(c as u32, 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x3040..=0x30FF | 0xAC00..=0xD7AF)
}

/// 文字 → 關鍵詞：英數字詞（小寫、去停用詞）＋ 中日韓連續字的雙字詞（單字落單時保留單字）
pub fn tokenize(text: &str, strip_stop: bool) -> Vec<String> {
    let mut t = text.to_lowercase();
    if strip_stop {
        let mut stops: Vec<&str> = STOP_ZH.to_vec();
        stops.sort_by_key(|s| std::cmp::Reverse(s.chars().count()));
        for s in stops {
            t = t.replace(s, " ");
        }
    }
    let mut out = Vec::new();
    let mut word = String::new();
    let mut han: Vec<char> = Vec::new();
    let flush_word = |w: &mut String, out: &mut Vec<String>| {
        if w.chars().count() >= 2 && !(strip_stop && STOP_EN.contains(&w.as_str())) {
            out.push(std::mem::take(w));
        } else {
            w.clear();
        }
    };
    let flush_han = |h: &mut Vec<char>, out: &mut Vec<String>| {
        match h.len() {
            0 => {}
            1 => out.push(h[0].to_string()),
            _ => {
                for w in h.windows(2) {
                    out.push(w.iter().collect());
                }
            }
        }
        h.clear();
    };
    for c in t.chars() {
        if is_cjk(c) {
            flush_word(&mut word, &mut out);
            han.push(c);
        } else if c.is_alphanumeric() || c == '_' {
            flush_han(&mut han, &mut out);
            word.push(c);
        } else {
            flush_word(&mut word, &mut out);
            flush_han(&mut han, &mut out);
        }
    }
    flush_word(&mut word, &mut out);
    flush_han(&mut han, &mut out);
    out
}

struct Doc {
    path: String,
    name: String,
    heading: String,
    line: usize,
    text: String,
    tf: HashMap<String, f64>,
    len: f64,
}

/// 把一份 Markdown 切成段落（以空行分段，過長的再切），每段記下最近的標題與起始行。
pub fn split_passages(text: &str) -> Vec<(String, usize, String)> {
    let mut out = Vec::new();
    let mut heading = String::new();
    let mut buf = String::new();
    let mut start = 0usize;
    let mut in_fence = false;
    let flush = |buf: &mut String, start: usize, heading: &str, out: &mut Vec<(String, usize, String)>| {
        let t = buf.trim();
        if t.chars().count() >= 4 {
            // 太長的段落按行再切，每段不超過約 500 字
            let mut cur = String::new();
            let mut cur_line = start;
            let mut ln = start;
            for l in t.lines() {
                if cur.chars().count() + l.chars().count() > 500 && !cur.is_empty() {
                    out.push((std::mem::take(&mut cur), cur_line, heading.to_string()));
                    cur_line = ln;
                }
                cur.push_str(l);
                cur.push('\n');
                ln += 1;
            }
            if !cur.trim().is_empty() {
                out.push((cur, cur_line, heading.to_string()));
            }
        }
        buf.clear();
    };
    for (i, line) in text.lines().enumerate() {
        let tl = line.trim_start();
        if tl.starts_with("```") || tl.starts_with("~~~") {
            in_fence = !in_fence;
        }
        if !in_fence && tl.starts_with('#') {
            let h = tl.trim_start_matches('#');
            if h.starts_with(' ') || h.is_empty() {
                flush(&mut buf, start, &heading, &mut out);
                heading = h.trim().trim_end_matches('#').trim().to_string();
                continue;
            }
        }
        if !in_fence && line.trim().is_empty() {
            flush(&mut buf, start, &heading, &mut out);
            continue;
        }
        if buf.is_empty() {
            start = i + 1;
        }
        buf.push_str(line);
        buf.push('\n');
    }
    flush(&mut buf, start, &heading, &mut out);
    out
}

/// 對一批 (路徑, 檔名, 全文) 回答問句；回傳最相關的前 `limit` 段（同一檔案最多 3 段）。
pub fn ask_texts(files: &[(String, String, String)], question: &str, limit: usize) -> Vec<Passage> {
    let q_terms: Vec<String> = {
        let mut seen = HashSet::new();
        tokenize(question, true).into_iter().filter(|t| seen.insert(t.clone())).collect()
    };
    if q_terms.is_empty() {
        return Vec::new();
    }
    let qset: HashSet<&str> = q_terms.iter().map(|s| s.as_str()).collect();
    let mut docs: Vec<Doc> = Vec::new();
    for (path, name, text) in files {
        for (body, line, heading) in split_passages(text) {
            let mut tf: HashMap<String, f64> = HashMap::new();
            let mut len = 0.0;
            for t in tokenize(&body, false) {
                len += 1.0;
                if qset.contains(t.as_str()) {
                    *tf.entry(t).or_insert(0.0) += 1.0;
                }
            }
            // 標題與檔名命中：算成多次出現
            for t in tokenize(&format!("{heading} {name}"), false) {
                if qset.contains(t.as_str()) {
                    *tf.entry(t).or_insert(0.0) += 2.0;
                }
            }
            docs.push(Doc { path: path.clone(), name: name.clone(), heading, line, text: body, tf, len });
        }
    }
    if docs.is_empty() {
        return Vec::new();
    }
    let n = docs.len() as f64;
    let avg = (docs.iter().map(|d| d.len).sum::<f64>() / n).max(1.0);
    let mut df: HashMap<&str, f64> = HashMap::new();
    for d in &docs {
        for t in d.tf.keys() {
            *df.entry(t.as_str()).or_insert(0.0) += 1.0;
        }
    }
    let (k1, b) = (1.5, 0.75);
    let mut scored: Vec<(f64, usize)> = Vec::new();
    for (i, d) in docs.iter().enumerate() {
        let mut s = 0.0;
        let mut hit = 0usize;
        for t in &q_terms {
            let Some(&f) = d.tf.get(t) else { continue };
            hit += 1;
            let dfv = df.get(t.as_str()).copied().unwrap_or(0.0);
            let idf = ((n - dfv + 0.5) / (dfv + 0.5) + 1.0).ln();
            s += idf * (f * (k1 + 1.0)) / (f + k1 * (1.0 - b + b * d.len / avg));
        }
        if hit == 0 {
            continue;
        }
        // 命中的不同關鍵詞越多越好（一句話裡同時出現多個詞，比單一詞重複更相關）
        s *= 1.0 + 0.35 * (hit as f64 - 1.0);
        scored.push((s, i));
    }
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal).then(a.1.cmp(&b.1)));
    let mut per_file: HashMap<&str, usize> = HashMap::new();
    let mut out = Vec::new();
    for (s, i) in scored {
        let d = &docs[i];
        let c = per_file.entry(d.path.as_str()).or_insert(0);
        if *c >= 3 {
            continue;
        }
        *c += 1;
        let mut terms: Vec<String> = q_terms.iter().filter(|t| d.tf.contains_key(*t)).cloned().collect();
        terms.sort();
        out.push(Passage { path: d.path.clone(), name: d.name.clone(), heading: d.heading.clone(), line: d.line, score: (s * 100.0).round() / 100.0, text: d.text.trim().chars().take(420).collect(), terms });
        if out.len() >= limit {
            break;
        }
    }
    out
}

/// 掃資料夾（沿用 `folder:search` 的檔案範圍）並回答問句
pub fn ask_folder(root: &str, question: &str, limit: usize) -> Vec<Passage> {
    let mut paths = Vec::new();
    crate::fs::walk_markdown(Path::new(root), &mut paths, 3000);
    let files: Vec<(String, String, String)> = paths
        .into_iter()
        .filter_map(|p| {
            let text = fs::read_to_string(&p).ok()?;
            let name = p.file_name()?.to_string_lossy().into_owned();
            Some((p.to_string_lossy().into_owned(), name, text))
        })
        .collect();
    ask_texts(&files, question, limit)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn f(name: &str, text: &str) -> (String, String, String) {
        (format!("/d/{name}"), name.to_string(), text.to_string())
    }

    #[test]
    fn tokenizes_cjk_bigrams_and_drops_question_words() {
        assert_eq!(tokenize("預算怎麼決定的", true), vec!["預算", "決定"]);
        assert_eq!(tokenize("Q3 budget plan", true), vec!["q3", "budget", "plan"]);
        assert_eq!(tokenize("what is the budget", true), vec!["budget"]);
        assert_eq!(tokenize("酒", false), vec!["酒"]);
    }

    #[test]
    fn splits_paragraphs_with_headings_and_lines() {
        let p = split_passages("# 預算\n\n第一段內容在這裡。\n\n## 細項\n第二段\n第三行\n");
        assert_eq!(p.len(), 2);
        assert_eq!(p[0].2, "預算");
        assert_eq!(p[0].1, 3);
        assert_eq!(p[1].2, "細項");
        assert!(p[1].0.contains("第三行"));
    }

    #[test]
    fn ranks_relevant_passage_first_and_limits_per_file() {
        let files = vec![
            f("a.md", "# 會議\n\n今天討論了團隊旅遊的安排。\n\n另一段講預算。\n"),
            f("b.md", "# 預算決定\n\n去年的預算是由財務部根據銷售額決定的，上限一百萬。\n"),
            f("c.md", "# 食譜\n\n番茄炒蛋要先炒蛋。\n"),
        ];
        let r = ask_texts(&files, "去年的預算是怎麼決定的？", 5);
        assert!(!r.is_empty());
        assert_eq!(r[0].name, "b.md");
        assert!(r[0].terms.contains(&"預算".to_string()));
        assert!(r.iter().all(|p| p.name != "c.md"));
    }

    #[test]
    fn empty_or_unmatched_question_gives_nothing() {
        let files = vec![f("a.md", "# x\n\nhello world content\n")];
        assert!(ask_texts(&files, "的了嗎", 5).is_empty());
        assert!(ask_texts(&files, "完全無關的詞語", 5).is_empty());
    }
}
