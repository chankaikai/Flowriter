// Flowriter 後台管理：只是一個放著管理介面（admin/dist/index.html，由 scripts/build-admin.mjs 產生）的視窗。
// 所有資料都在這台電腦：金庫存在網頁的本機儲存裡，發布直接呼叫 GitHub API，不經過任何伺服器。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("啟動後台失敗");
}
