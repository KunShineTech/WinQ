use crate::frame::{self, Target};
use std::{
    io::{Read, Write},
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{ipc::Response, State};

#[derive(Default)]
pub struct Catalog {
    entries: Mutex<(u64, Vec<Target>)>,
    epoch: std::sync::Arc<AtomicU64>,
}

#[tauri::command]
pub fn sources(
    window: tauri::WebviewWindow,
    state: State<'_, Catalog>,
    fixture: State<'_, Option<Target>>,
) -> Result<Vec<(String, String)>, String> {
    if window.label() != "main" {
        return Err("仅工作台可读取窗口".into());
    }
    let targets = if let Some(t) = fixture.inner() {
        vec![t.clone()]
    } else {
        frame::windows()
    };
    let mut entry = state.entries.lock().map_err(|_| "窗口列表不可用")?;
    entry.0 += 1;
    let rows = targets
        .iter()
        .enumerate()
        .map(|(i, t)| {
            (
                format!("{}-{i}", entry.0),
                format!("{} · PID {} · #{}", t.title, t.pid, i + 1),
            )
        })
        .collect();
    entry.1 = targets;
    Ok(rows)
}

#[tauri::command]
pub fn forget(window: tauri::WebviewWindow, state: State<'_, Catalog>) {
    if window.label() != "main" {
        return;
    }
    state.epoch.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut catalog) = state.entries.lock() {
        catalog.1.clear();
    }
}

#[tauri::command]
pub async fn snapshot(
    window: tauri::WebviewWindow,
    key: String,
    state: State<'_, Catalog>,
) -> Result<Response, String> {
    if window.label() != "main" {
        return Err("仅工作台可采样".into());
    }
    let epoch = state.epoch.load(Ordering::SeqCst);
    let request = {
        let mut entry = state.entries.lock().map_err(|_| "窗口列表不可用")?;
        let list = std::mem::take(&mut entry.1);
        let t = list
            .iter()
            .enumerate()
            .find(|(i, _)| key == format!("{}-{i}", entry.0))
            .map(|(_, t)| t)
            .ok_or("请重新选择窗口")?;
        format!("{}\n{}\n{}", t.hwnd, t.pid, t.title)
    };
    let generation = state.epoch.clone();
    let data = tauri::async_runtime::spawn_blocking(move || {
        collect(request, || generation.load(Ordering::SeqCst) != epoch)
    })
    .await
    .map_err(|_| "采样任务异常")??;
    Ok(Response::new(data))
}

fn collect(request: String, canceled: impl Fn() -> bool) -> Result<Vec<u8>, String> {
    let err = "无法读取该窗口，请确认窗口可见且未变化，或改用离线图片";
    if canceled() {
        return Err("已取消".into());
    }
    let mut child = Command::new(std::env::current_exe().map_err(|_| err)?)
        .arg("--frame-helper")
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| err)?;
    let output = child.stdout.take().ok_or(err)?;
    let reader = std::thread::spawn(move || {
        let mut data = Vec::new();
        output
            .take(frame::MAX_BYTES as u64 + 1)
            .read_to_end(&mut data)?;
        Ok::<_, std::io::Error>(data)
    });
    let start = Instant::now();
    let result = (|| {
        child
            .stdin
            .take()
            .ok_or(err)?
            .write_all(request.as_bytes())
            .map_err(|_| err)?;
        loop {
            if canceled() {
                return Err("已取消");
            }
            if start.elapsed() > Duration::from_secs(5) {
                return Err("采样超时，请换一个窗口再试");
            }
            if let Some(status) = child.try_wait().map_err(|_| err)? {
                return status.success().then_some(()).ok_or(err);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    })();
    if result.is_err() {
        let _ = child.kill();
    }
    let _ = child.wait();
    let data = reader.join().map_err(|_| err)?.map_err(|_| err)?;
    result?;
    if canceled() || data.len() <= 20 || data.len() > frame::MAX_BYTES {
        return Err(err.into());
    }
    Ok(data)
}
