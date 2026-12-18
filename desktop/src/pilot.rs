//! Native UIA pilot. The only eligible target is a fresh, private edit control.
//! No caller-supplied window handle, PID, selector or user data crosses this boundary.
use crate::policy::{require, Feature};
use std::{
    io::Write,
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use windows::Win32::{Foundation::HWND, System::Com::*, UI::Accessibility::*};
use windows_sys::Win32::UI::WindowsAndMessaging::*;

const SAMPLE: &str = "WinQ 原生验证 7359";

pub fn target() -> Option<()> {
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(7));
        std::process::exit(3);
    });
    unsafe {
        let h = CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            windows_sys::w!("EDIT"),
            windows_sys::w!(""),
            WS_POPUP | WS_VISIBLE | ES_AUTOHSCROLL as u32,
            -30000,
            10,
            320,
            48,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        );
        if h.is_null() {
            return None;
        }
        let mut out = std::io::stdout().lock();
        out.write_all(&(h as u64).to_le_bytes()).ok()?;
        out.flush().ok()?;
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    Some(())
}

fn roundtrip(h: HWND, pid: u32) -> Option<()> {
    unsafe {
        let mut owner = 0;
        if GetWindowThreadProcessId(h.0, &mut owner) == 0 || owner != pid {
            return None;
        }
        let automation: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()?;
        let node = automation.ElementFromHandle(h).ok()?;
        if node.CurrentProcessId().ok()? as u32 != pid
            || node.CurrentControlType().ok()? != UIA_EditControlTypeId
            || node.CurrentIsPassword().ok()?.as_bool()
            || !node.CurrentIsEnabled().ok()?.as_bool()
        {
            return None;
        }
        let pattern: IUIAutomationValuePattern =
            node.GetCurrentPatternAs(UIA_ValuePatternId).ok()?;
        if pattern.CurrentIsReadOnly().ok()?.as_bool() || !pattern.CurrentValue().ok()?.is_empty() {
            return None;
        }
        pattern.SetValue(&SAMPLE.into()).ok()?;
        if pattern.CurrentValue().ok()? != SAMPLE {
            return None;
        }
        let mut buf = [0u16; 64];
        let n = SendMessageW(h.0, WM_GETTEXT, buf.len(), buf.as_mut_ptr() as isize);
        (n > 0 && String::from_utf16(&buf[..n as usize]).ok()? == SAMPLE).then_some(())
    }
}

pub fn worker() -> Option<()> {
    use std::io::Read;
    let mut child = Command::new(std::env::current_exe().ok()?)
        .arg("--pilot-target")
        .creation_flags(0x08000000)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let result = (|| {
        let mut bytes = [0u8; 8];
        child.stdout.take()?.read_exact(&mut bytes).ok()?;
        if child.try_wait().ok()?.is_some() {
            return None;
        }
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
        }
        let result = roundtrip(HWND(u64::from_le_bytes(bytes) as *mut _), child.id());
        unsafe {
            CoUninitialize();
        }
        result
    })();
    let _ = child.kill();
    let _ = child.wait();
    result
}

#[tauri::command]
pub async fn pilot(window: tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("仅工作台可启动试点".into());
    }
    require(&window, Feature::Lab)?;
    tauri::async_runtime::spawn_blocking(|| {
        let err = "原生测试失败，未重试";
        let mut child = Command::new(std::env::current_exe().map_err(|_| err)?)
            .arg("--pilot-worker")
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| err)?;
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(5) {
            match child.try_wait() {
                Ok(Some(status)) => return status.success().then_some(()).ok_or(err),
                Ok(None) => std::thread::sleep(Duration::from_millis(25)),
                Err(_) => break,
            }
        }
        let _ = child.kill();
        let _ = child.wait();
        Err(err)
    })
    .await
    .map_err(|_| "原生测试任务失败")?
    .map_err(str::to_string)
}
