#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use tauri::Manager;
mod frame;
mod ocr;
mod pilot;
mod policy;
use policy::{require, Feature};
mod inspect;
mod lab;
mod observe;
mod voice;
use winq_planner::{Candidate, Planner, Request};

#[tauri::command]
fn openai_config(window: tauri::WebviewWindow) -> Result<&'static winq_planner::Config, String> {
    if window.label() != "main" {
        return Err("仅工作台可读取模型配置".into());
    }
    winq_planner::config()
}

#[tauri::command]
async fn propose(
    window: tauri::WebviewWindow,
    planner: tauri::State<'_, Planner>,
    request: Request,
) -> Result<Candidate, String> {
    if window.label() != "main" {
        return Err("仅工作台可生成计划".into());
    }
    if *window.app_handle().state::<bool>() && request.provider != "demo" {
        return Err("自动测试仅启用离线示例".into());
    }
    if request.provider != "demo" {
        require(&window, Feature::Model)?;
        if request.image.is_some() {
            require(&window, Feature::Image)?;
        }
    }
    planner.propose(request).await
}

#[tauri::command]
async fn locate_control(
    window: tauri::WebviewWindow,
    planner: tauri::State<'_, Planner>,
    request: winq_planner::Lookup,
) -> Result<usize, String> {
    if window.label() != "main" || *window.app_handle().state::<bool>() {
        return Err("仅正常运行的工作台可请求模型定位".into());
    }
    require(&window, Feature::Model)?;
    require(&window, Feature::Names)?;
    planner.locate(request).await
}

#[tauri::command]
fn cancel_plan(window: tauri::WebviewWindow, planner: tauri::State<'_, Planner>, id: u32) {
    if window.label() == "main" {
        planner.cancel(id);
    }
}

type Inspection = (Vec<winq::Step>, Result<winq::notes::Forecast, String>);
#[tauri::command]
fn inspect_plan(input: String) -> Result<Inspection, String> {
    let steps = winq::plan(&input)?;
    let prediction = winq::notes::forecast(&steps);
    Ok((steps, prediction))
}

#[tauri::command]
fn preview(input: String) -> Result<Vec<winq::Step>, String> {
    winq::plan(&input)
}

#[tauri::command]
fn smoke_result(app: tauri::AppHandle, ok: bool, stage: u8, diagnostic: String) {
    if *app.state::<bool>() {
        if !ok {
            eprintln!("smoke {stage}: {diagnostic}");
        }
        app.exit(if ok { 0 } else { i32::from(stage.max(3)) });
    }
}

fn main() {
    let mode = std::env::args().nth(1);
    if mode.as_deref() == Some("--pilot-target") {
        std::process::exit(if pilot::target().is_some() { 0 } else { 1 })
    }
    if mode.as_deref() == Some("--pilot-worker") {
        std::process::exit(if pilot::worker().is_some() { 0 } else { 1 })
    }
    if matches!(
        mode.as_deref(),
        Some("--frame-helper" | "--controls-helper")
    ) {
        std::process::exit(
            if frame::helper(mode.as_deref() == Some("--controls-helper")).is_some() {
                0
            } else {
                1
            },
        );
    }
    let smoke = std::env::args().any(|a| a == "--smoke");
    tauri::Builder::default()
        .manage(smoke)
        .manage(std::sync::Mutex::new(policy::Policy::default()))
        .manage(Planner::default())
        .manage(lab::Lab::default())
        .manage(observe::Catalog::default())
        .manage(voice::Voice::default())
        .setup(move |app| {
            app.manage(if smoke {
                Some(frame::fixture().ok_or("无法创建测试窗口")?)
            } else {
                None
            });
            if smoke {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_secs(27));
                    handle.exit(2);
                });
            } else {
                app.get_webview_window("main").ok_or("缺少主窗口")?.show()?;
            }
            Ok(())
        })
        .on_page_load(move |view, event| {
            if smoke && matches!(event.event(), tauri::webview::PageLoadEvent::Finished) {
                let _ = view.eval(if view.label() == "main" {
                    include_str!("../smoke.js")
                } else {
                    include_str!("../lab-smoke.js")
                });
            }
        })
        .invoke_handler(tauri::generate_handler![
            policy::access,
            pilot::pilot,
            ocr::read_text,
            preview,
            inspect_plan,
            openai_config,
            propose,
            cancel_plan,
            smoke_result,
            observe::sources,
            observe::snapshot,
            observe::controls,
            observe::refresh_controls,
            observe::pin_window,
            observe::unpin_window,
            observe::revisit_window,
            locate_control,
            observe::watch_frame,
            voice::dictate,
            voice::task_voice,
            voice::cancel_voice,
            observe::forget,
            lab::open_lab,
            lab::lab_review,
            lab::lab_approve,
            lab::lab_confirm,
            lab::lab_pause,
            lab::lab_revise,
            lab::lab_stop
        ])
        .run(tauri::generate_context!())
        .expect("无法启动 WinQ，请检查 WebView2 运行时");
}
