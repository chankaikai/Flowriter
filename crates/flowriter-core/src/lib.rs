//! Flowriter 核心（Rust）。
//!
//! 遷移原則：行為與 `src/main/index.ts` 的同名 IPC 逐條對應——同樣的過濾規則、同樣的失敗回傳（None／false），
//! 前端不用改。這個 crate 不依賴任何外部套件，所以 `cargo test` 在哪裡都能跑；
//! Tauri 外殼（`src-tauri`）只負責把這些函式包成 command。

pub mod ai;
pub mod ask;
pub mod backup;
pub mod base64;
pub mod cache;
pub mod collab;
pub mod export;
pub mod fs;
pub mod fsops;
pub mod gitsync;
pub mod history;
pub mod imagehost;
pub mod inbox;
pub mod json;
pub mod linkgraph;
pub mod music;
pub mod jsonv;
pub mod sha1;
pub mod store;
pub mod toolchain;
pub mod update;
pub mod url;
pub mod window;

pub use fs::*;
pub use fsops::*;
pub use store::{ok_voice_id, voice_delete, voice_load, voice_save, read_sidecar, sidecar_file, sidecar_limit, write_sidecar, Aead, CapsuleMeta, CapsuleOpen, Capsules, Drawer};
pub use history::{HistOpts, History, HistoryIndexItem, HistoryItem, SaveResult};
