#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::Manager;

#[tauri::command]
fn preview(input: String) -> Result<Vec<winq::Step>, String> {
    winq::plan(&input)
}

#[tauri::command]
fn smoke_result(app: tauri::AppHandle, ok: bool) {
    if *app.state::<bool>() {
        app.exit(if ok { 0 } else { 1 });
    }
}

fn main() {
    let smoke = std::env::args().any(|a| a == "--smoke");
    tauri::Builder::default()
        .manage(smoke)
        .setup(move |app| {
            if smoke {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(20));
                    handle.exit(2);
                });
            } else {
                app.get_webview_window("main").ok_or("缺少主窗口")?.show()?;
            }
            Ok(())
        })
        .on_page_load(move |view, event| {
            if smoke && matches!(event.event(), tauri::webview::PageLoadEvent::Finished) {
                let _ = view.eval(include_str!("../smoke.js"));
            }
        })
        .invoke_handler(tauri::generate_handler![preview, smoke_result])
        .run(tauri::generate_context!())
        .expect("无法启动 WinQ，请检查 WebView2 运行时");
}
