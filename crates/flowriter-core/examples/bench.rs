//! 核心熱路徑的粗略計時：cargo run --release --example bench
use flowriter_core::{ask, collab, fs, jsonv::Json};
use std::time::Instant;

fn t<R>(name: &str, f: impl FnOnce() -> R) -> R {
    let s = Instant::now();
    let r = f();
    println!("{name:<44} {:>9.2} ms", s.elapsed().as_secs_f64() * 1000.0);
    r
}

fn main() {
    let para = "這是一段用來測試效能的文字，包含中文與 English words，以及一些數字 12345 和標點。\n";
    let big: String = (0..20000).map(|i| format!("## 標題 {i}\n\n{para}{para}\n")).collect();
    println!("大文件：{} 字元", big.chars().count());
    let blocks = t("collab::split_blocks (6 萬段)", || collab::split_blocks(&big));
    println!("  段落數 {}", blocks.len());
    let mut edited = big.clone();
    edited.insert_str(0, "新增的開頭\n\n");
    let end = edited.len();
    edited.push_str("\n\n新增的結尾\n");
    let _ = end;
    t("collab::merge3 (兩邊各改一處，6 萬段)", || collab::merge3(&big, &edited, &big));
    let small: String = (0..300).map(|i| format!("段落{i} {para}\n")).collect();
    let small2 = small.replace("段落150", "段落150 改");
    t("collab::merge3 (300 段，常見大小)", || collab::merge3(&small, &small2, &small));
    let files: Vec<(String, String, String)> = (0..2000).map(|i| (format!("f{i}.md"), format!("f{i}"), format!("# 文件{i}\n\n{para}{para}關鍵詞{i}\n\n{para}"))).collect();
    t("ask::ask_texts (2000 份文件)", || ask::ask_texts(&files, "關鍵詞77 效能", 8));
    let json: String = format!("[{}]", (0..50000).map(|i| format!("{{\"a\":{i},\"b\":\"文字{i}\"}}")).collect::<Vec<_>>().join(","));
    t("jsonv::parse (5 萬物件)", || Json::parse(&json).is_some());
    let dir = std::env::temp_dir().join("fw_bench");
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    for i in 0..3000 {
        std::fs::write(dir.join(format!("n{i}.md")), format!("# {i}\n\n{para}")).unwrap();
    }
    t("fs::list_all (3000 檔)", || fs::list_all(dir.to_str().unwrap()).len());
    t("fs::search_folder (3000 檔)", || fs::search_folder(dir.to_str().unwrap(), "效能").len());
    t("ask::ask_folder (3000 檔)", || ask::ask_folder(dir.to_str().unwrap(), "效能 測試", 8).len());
    let _ = std::fs::remove_dir_all(&dir);
}
