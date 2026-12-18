//! One utterance per foreground request. Only the embedded script runs.
use std::{
    io::Read,
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tauri::{State, WebviewWindow};

#[derive(Default)]
pub struct Voice {
    last: AtomicU64,
    canceled: Arc<AtomicU64>,
}

#[tauri::command]
pub fn cancel_voice(window: WebviewWindow, state: State<'_, Voice>, id: u64) {
    if window.label() == "main" || window.label().starts_with("lab-") {
        state.canceled.fetch_max(id, Ordering::SeqCst);
    }
}

fn listen(cancel: impl Fn() -> bool, mode: &str, grammar: &str) -> Result<String, String> {
    if cancel() {
        return Err("已取消听写".into());
    }
    let path =
        std::path::PathBuf::from(std::env::var_os("SystemRoot").ok_or("未找到 Windows 目录")?)
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let mut child = Command::new(path)
        .args([
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            include_str!("../voice.ps1"),
        ])
        .env("WINQ_VOICE_MODE", mode)
        .env("WINQ_SPEECH_GRAMMAR", grammar)
        .env(
            "WINQ_SYNTH_CASE",
            match grammar {
                "notes" => "note",
                "task" => "task",
                _ => "meeting",
            },
        )
        .creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动 Windows 本地听写组件")?;
    let start = Instant::now();
    let result = (|| {
        loop {
            if cancel() {
                return Err("已取消听写");
            }
            if start.elapsed() > Duration::from_secs(15) {
                return Err("听写超时，请缩短语句");
            }
            if let Some(status) = child.try_wait().map_err(|_| "听写进程异常")? {
                if status.code() == Some(6) {
                    if grammar == "task" {
                        return Err("未确认暂停或恢复指令，请重试");
                    }
                    return Err("未能确认指令，请说“记下”加内容或“浏览便签”");
                }
                if status.code() == Some(3) {
                    return Err("未识别到语音，请重试或输入文字");
                }
                if !status.success() {
                    return Err("听写不可用，请检查简体中文语音包、麦克风和系统权限");
                }
                break;
            }
            std::thread::sleep(Duration::from_millis(35));
        }
        let mut text = String::new();
        child
            .stdout
            .take()
            .ok_or("缺少听写结果")?
            .take(4096)
            .read_to_string(&mut text)
            .map_err(|_| "听写结果编码异常")?;
        let text = text.trim();
        if text.is_empty()
            || text.encode_utf16().count() > 500
            || text.chars().any(char::is_control)
        {
            return Err("听写结果为空或过长，请重新输入");
        }
        Ok(text.to_owned())
    })();
    if result.is_err() {
        let _ = child.kill();
    }
    let _ = child.wait();
    result.map_err(str::to_owned)
}

#[tauri::command]
pub async fn dictate(
    window: WebviewWindow,
    state: State<'_, Voice>,
    smoke: State<'_, bool>,
    id: u64,
    notes: bool,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("仅工作台可启动听写".into());
    }
    recognize(
        window,
        state,
        smoke,
        id,
        if notes { "notes" } else { "free" },
    )
    .await
}
#[tauri::command]
pub async fn task_voice(
    window: WebviewWindow,
    state: State<'_, Voice>,
    smoke: State<'_, bool>,
    id: u64,
) -> Result<String, String> {
    if !window.label().starts_with("lab-") {
        return Err("仅测试窗口可用".into());
    }
    crate::policy::require(&window, crate::policy::Feature::Lab)?;
    recognize(window, state, smoke, id, "task").await
}
async fn recognize(
    window: WebviewWindow,
    state: State<'_, Voice>,
    smoke: State<'_, bool>,
    id: u64,
    grammar: &'static str,
) -> Result<String, String> {
    crate::policy::require(&window, crate::policy::Feature::Voice)?;
    if id == 0 || state.last.fetch_max(id, Ordering::SeqCst) >= id {
        return Err("听写请求已过期".into());
    }
    state.canceled.fetch_max(id - 1, Ordering::SeqCst);
    let canceled = state.canceled.clone();
    let fixture = *smoke;
    let hwnd = window.hwnd().map_err(|_| "窗口已失效")?.0 as usize;
    tauri::async_runtime::spawn_blocking(move || {
        let stop = || {
            canceled.load(Ordering::SeqCst) >= id
                || (!fixture
                    && unsafe {
                        windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() as usize
                            != hwnd
                    })
        };
        listen(stop, if fixture { "fixture" } else { "mic" }, grammar)
    })
    .await
    .map_err(|_| "听写任务异常")?
}
