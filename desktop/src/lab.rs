//! One dedicated WebView per session. No HWND or screen pixels come from the caller.
use std::{
    sync::{
        atomic::{AtomicU32, Ordering},
        Mutex,
    },
    time::Instant,
};
use tauri::{Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use winq::{
    execution::{Review, Session},
    Step,
};

#[derive(Default)]
pub struct Lab {
    serial: AtomicU32,
    reviewed: AtomicU32,
    active: Mutex<Option<Session>>,
}
impl Lab {
    pub fn halt(&self) {
        if let Ok(mut guard) = self.active.lock() {
            if let Some(task) = guard.as_mut() {
                task.stop();
            }
        }
    }
    fn with<T>(
        &self,
        window: &WebviewWindow,
        op: impl FnOnce(&mut Session) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut guard = self.active.lock().map_err(|_| "测试会话不可用")?;
        let s = guard.as_mut().ok_or("没有活动会话")?;
        if window.label() != format!("lab-{}", s.id()) {
            return Err("该窗口无审批权限".into());
        }
        op(s)
    }
    fn close(&self, id: u32) {
        if let Ok(mut active) = self.active.lock() {
            if active.as_ref().is_some_and(|s| s.id() == id) {
                *active = None;
            }
        }
    }
}

#[tauri::command]
pub async fn open_lab(window: WebviewWindow, input: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅可从工作台打开".into());
    }
    crate::policy::require(&window, crate::policy::Feature::Lab)?;
    winq::notes::forecast(&winq::plan(&input)?)?;
    let app = window.app_handle();
    let state = app.state::<Lab>();
    let id = state.serial.fetch_add(1, Ordering::Relaxed) + 1;
    {
        let mut active = state.active.lock().map_err(|_| "测试会话不可用")?;
        if active.is_some() {
            return Err("请先关闭上一次的隔离测试窗口".into());
        }
        *active = Some(Session::new(id, &input, Instant::now())?);
    }
    let hidden = *app.state::<bool>();
    let result =
        WebviewWindowBuilder::new(app, format!("lab-{id}"), WebviewUrl::App("lab.html".into()))
            .title("WinQ · 隔离测试")
            .inner_size(860., 640.)
            .min_inner_size(760., 580.)
            .center()
            .visible(!hidden)
            .focused(!hidden)
            .disable_drag_drop_handler()
            .build();
    let Ok(lab) = result else {
        state.close(id);
        return Err("无法打开隔离窗口".into());
    };
    // Creation of an initially hidden window may emit a preliminary blur.
    let had_focus = std::sync::atomic::AtomicBool::new(foreground(&lab));
    let handle = app.clone();
    lab.on_window_event(move |event| {
        let state = handle.state::<Lab>();
        match event {
            tauri::WindowEvent::Destroyed => state.close(id),
            tauri::WindowEvent::Focused(true) => had_focus.store(true, Ordering::SeqCst),
            tauri::WindowEvent::Focused(false)
                if had_focus.load(Ordering::SeqCst)
                    && state.reviewed.load(Ordering::SeqCst) == id =>
            {
                if let Ok(mut active) = state.active.lock() {
                    if let Some(s) = active.as_mut().filter(|s| s.id() == id) {
                        s.stop();
                    }
                }
            }
            _ => {}
        }
    });
    Ok(())
}

fn foreground(window: &WebviewWindow) -> bool {
    window.hwnd().is_ok_and(|handle| unsafe {
        !handle.0.is_null()
            && windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() == handle.0
    })
}

#[tauri::command]
pub fn lab_review(window: WebviewWindow, state: State<'_, Lab>) -> Result<Review, String> {
    state.with(&window, |s| {
        let review = s.review(Instant::now())?;
        state.reviewed.store(s.id(), Ordering::SeqCst);
        Ok(review)
    })
}
#[tauri::command]
pub fn lab_approve(
    window: WebviewWindow,
    state: State<'_, Lab>,
    id: u32,
    index: usize,
) -> Result<Step, String> {
    let focused = foreground(&window);
    crate::policy::require(&window, crate::policy::Feature::Lab)?;
    state.with(&window, |s| s.approve(id, index, focused, Instant::now()))
}
#[tauri::command]
pub fn lab_confirm(
    window: WebviewWindow,
    state: State<'_, Lab>,
    id: u32,
    index: usize,
    actual: winq::notes::Snapshot,
) -> Result<Option<Review>, String> {
    let focused = foreground(&window);
    state.with(&window, |s| {
        s.verify_result(id, index, focused, actual, Instant::now())
    })
}
#[tauri::command]
pub fn lab_stop(window: WebviewWindow, state: State<'_, Lab>) -> Result<(), String> {
    state.with(&window, |s| {
        s.stop();
        Ok(())
    })
}

#[tauri::command]
pub fn lab_pause(
    window: WebviewWindow,
    state: State<'_, Lab>,
    id: u32,
    index: usize,
    actual: winq::notes::Snapshot,
    paused: bool,
) -> Result<Option<Review>, String> {
    let focused = foreground(&window);
    state.with(&window, |s| {
        s.set_paused(id, index, focused, actual, paused, Instant::now())
    })
}

#[tauri::command]
pub fn lab_revise(
    window: WebviewWindow,
    state: State<'_, Lab>,
    id: u32,
    index: usize,
    actual: winq::notes::Snapshot,
    input: String,
) -> Result<Review, String> {
    let focused = foreground(&window);
    state.with(&window, |s| {
        s.revise(id, index, focused, actual, &input, Instant::now())
    })
}
