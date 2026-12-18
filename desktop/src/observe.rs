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

struct Watch {
    key: String,
    target: Target,
    started: Instant,
    previous: Option<Instant>,
    count: u32,
}
#[derive(Default)]
pub struct Catalog {
    watch: Mutex<Option<Watch>>,
    pins: Mutex<Vec<(String, Target, Instant)>>,
    inspection: Mutex<Option<(String, Target, Instant)>>,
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
    crate::policy::require(&window, crate::policy::Feature::Window)?;
    state.end_watch();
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
    state.end_watch();
    if let Ok(mut catalog) = state.entries.lock() {
        catalog.1.clear();
    }
}

impl Catalog {
    fn end_watch(&self) {
        self.epoch.fetch_add(1, Ordering::SeqCst);
        if let Ok(mut item) = self.inspection.lock() {
            *item = None;
        }
        if let Ok(mut guard) = self.watch.lock() {
            *guard = None;
        }
    }
    fn take(&self, key: &str) -> Result<Target, String> {
        let mut entry = self.entries.lock().map_err(|_| "窗口列表不可用")?;
        let list = std::mem::take(&mut entry.1);
        list.into_iter()
            .enumerate()
            .find(|(i, _)| key == format!("{}-{i}", entry.0))
            .map(|(_, t)| t)
            .ok_or_else(|| "请重新选择窗口".into())
    }
    fn next(&self, key: String, first: bool) -> Result<Target, String> {
        let mut guard = self.watch.lock().map_err(|_| "观察不可用")?;
        let now = Instant::now();
        if first {
            let target = self.take(&key)?;
            *guard = Some(Watch {
                key: key.clone(),
                target,
                started: now,
                previous: None,
                count: 0,
            });
        }
        let w = guard
            .as_mut()
            .filter(|w| w.key == key)
            .ok_or("观察已结束")?;
        if w.started.elapsed() >= Duration::from_secs(60) || w.count >= 30 {
            *guard = None;
            return Err("观察已到期".into());
        }
        if w.previous
            .is_some_and(|t| t.elapsed() < Duration::from_secs(1))
        {
            return Err("采样过于频繁".into());
        }
        w.previous = Some(now);
        w.count += 1;
        Ok(w.target.clone())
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
    crate::policy::require(&window, crate::policy::Feature::Window)?;
    let epoch = state.epoch.load(Ordering::SeqCst);
    sample(&state, state.take(&key)?, epoch, false).await
}

#[tauri::command]
pub async fn controls(
    window: tauri::WebviewWindow,
    key: String,
    state: State<'_, Catalog>,
) -> Result<Response, String> {
    if window.label() != "main" {
        return Err("仅工作台可识别控件".into());
    }
    crate::policy::require(&window, crate::policy::Feature::Window)?;
    let epoch = state.epoch.load(Ordering::SeqCst);
    let target = state.take(&key)?;
    inspect_once(&state, key, target, epoch).await
}

async fn inspect_once(
    state: &Catalog,
    key: String,
    target: Target,
    epoch: u64,
) -> Result<Response, String> {
    let result = sample(state, target.clone(), epoch, true).await?;
    let mut guard = state.inspection.lock().map_err(|_| "控件快照不可用")?;
    if state.epoch.load(Ordering::SeqCst) != epoch {
        return Err("已取消".into());
    }
    *guard = Some((key, target, Instant::now()));
    Ok(result)
}

#[tauri::command]
pub async fn refresh_controls(
    window: tauri::WebviewWindow,
    key: String,
    state: State<'_, Catalog>,
) -> Result<Response, String> {
    if window.label() != "main" {
        return Err("仅工作台可重新识别".into());
    }
    crate::policy::require(&window, crate::policy::Feature::Window)?;
    let epoch = state.epoch.load(Ordering::SeqCst);
    let (_, target, _) = state
        .inspection
        .lock()
        .map_err(|_| "控件快照不可用")?
        .take()
        .filter(|(k, _, t)| k == &key && t.elapsed() < Duration::from_secs(120))
        .ok_or("控件快照已失效，请重新选择窗口")?;
    inspect_once(&state, key, target, epoch).await
}

#[tauri::command]
pub async fn watch_frame(
    window: tauri::WebviewWindow,
    key: String,
    first: bool,
    state: State<'_, Catalog>,
) -> Result<Response, String> {
    if window.label() != "main" {
        return Err("仅工作台可观察".into());
    }
    crate::policy::require(&window, crate::policy::Feature::Window)?;
    let epoch = state.epoch.load(Ordering::SeqCst);
    let result = sample(&state, state.next(key, first)?, epoch, false).await;
    if result.is_err() && state.epoch.load(Ordering::SeqCst) == epoch {
        state.end_watch()
    }
    result
}

async fn sample(state: &Catalog, t: Target, epoch: u64, inspect: bool) -> Result<Response, String> {
    let request = format!("{}\n{}\n{}", t.hwnd, t.pid, t.title);
    let generation = state.epoch.clone();
    let data = tauri::async_runtime::spawn_blocking(move || {
        collect(request, inspect, || {
            generation.load(Ordering::SeqCst) != epoch
        })
    })
    .await
    .map_err(|_| "采样任务异常")??;
    Ok(Response::new(data))
}
fn collect(request: String, inspect: bool, canceled: impl Fn() -> bool) -> Result<Vec<u8>, String> {
    let limit = frame::MAX_BYTES
        + if inspect {
            crate::inspect::MAX_EXTRA
        } else {
            0
        };
    let err = if inspect {
        "无法读取控件，请重新选择窗口或改用单帧采样"
    } else {
        "无法读取该窗口，请确认窗口可见且未变化，或改用离线图片"
    };
    if canceled() {
        return Err("已取消".into());
    }
    let mut child = Command::new(std::env::current_exe().map_err(|_| err)?)
        .arg(if inspect {
            "--controls-helper"
        } else {
            "--frame-helper"
        })
        .creation_flags(0x08000000)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| err)?;
    let output = child.stdout.take().ok_or(err)?;
    let reader = std::thread::spawn(move || {
        let mut data = Vec::new();
        output.take(limit as u64 + 1).read_to_end(&mut data)?;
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
    if canceled() || data.len() <= 20 || data.len() > limit {
        return Err(err.into());
    }
    Ok(data)
}

#[tauri::command]
pub fn pin_window(
    window: tauri::WebviewWindow,
    state: State<'_, Catalog>,
    key: String,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅工作台可固定窗口".into());
    }
    crate::policy::require(&window, crate::policy::Feature::Window)?;
    let inspected = state.inspection.lock().map_err(|_| "控件快照不可用")?;
    let (_, target, _) = inspected
        .as_ref()
        .filter(|(k, _, t)| *k == key && t.elapsed() < Duration::from_secs(120))
        .ok_or("请重新识别窗口")?;
    let mut pins = state.pins.lock().map_err(|_| "无法固定窗口")?;
    pins.retain(|(_, _, t)| t.elapsed() < Duration::from_secs(120));
    if pins.iter().any(|(_, p, _)| p == target) {
        return Err("这个窗口已固定".into());
    }
    if pins.len() >= 3 {
        return Err("最多固定三个窗口，请先移除一项".into());
    }
    pins.push((key, target.clone(), Instant::now()));
    Ok(())
}

#[tauri::command]
pub fn unpin_window(window: tauri::WebviewWindow, state: State<'_, Catalog>, key: String) {
    if window.label() == "main" {
        if let Ok(mut pins) = state.pins.lock() {
            pins.retain(|(k, _, _)| k != &key)
        }
    }
}

#[tauri::command]
pub async fn revisit_window(
    window: tauri::WebviewWindow,
    state: State<'_, Catalog>,
    key: String,
) -> Result<Response, String> {
    if window.label() != "main" {
        return Err("仅工作台可重访窗口".into());
    }
    crate::policy::require(&window, crate::policy::Feature::Window)?;
    state.end_watch();
    let epoch = state.epoch.load(Ordering::SeqCst);
    let target = state
        .pins
        .lock()
        .map_err(|_| "无法读取窗口")?
        .iter()
        .find(|(k, _, t)| *k == key && t.elapsed() < Duration::from_secs(120))
        .map(|(_, p, _)| p.clone())
        .ok_or("固定记录过期，请重新选择窗口")?;
    inspect_once(&state, key, target, epoch).await
}
