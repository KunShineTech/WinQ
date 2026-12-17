//! Window-only one-shot capture. The blocking GDI operation runs in a short-lived child.
use std::{
    io::{Read, Write},
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Gdi::*,
    Storage::Xps::PrintWindow,
    UI::{HiDpi::*, WindowsAndMessaging::*},
};

pub const MAX_BYTES: usize = 16_000_000 * 4 + 20;
#[derive(PartialEq, Debug, Clone)]
pub struct Target {
    pub hwnd: usize,
    pub pid: u32,
    pub title: String,
}

fn target(hwnd: HWND) -> Option<Target> {
    let mut pid = 0;
    let mut text = [0u16; 1024];
    // The handle is borrowed and may have disappeared. Check every lookup.
    unsafe {
        if IsWindowVisible(hwnd) == 0
            || IsIconic(hwnd) != 0
            || GetWindowThreadProcessId(hwnd, &mut pid) == 0
            || pid == std::process::id()
        {
            return None;
        }
        let n = GetWindowTextW(hwnd, text.as_mut_ptr(), text.len() as i32);
        if n <= 0 || n as usize >= text.len() - 1 {
            return None;
        }
        let title = String::from_utf16(&text[..n as usize]).ok()?;
        if title.trim().is_empty() {
            return None;
        }
        Some(Target {
            hwnd: hwnd as usize,
            pid,
            title,
        })
    }
}

pub fn windows() -> Vec<Target> {
    unsafe extern "system" fn visit(hwnd: HWND, data: isize) -> i32 {
        // EnumWindows invokes this synchronously, so the vector outlives the callback.
        let list = &mut *(data as *mut Vec<Target>);
        if let Some(t) = target(hwnd) {
            list.push(t)
        }
        (list.len() < 256) as i32
    }
    let mut list = Vec::new();
    unsafe {
        EnumWindows(Some(visit), &mut list as *mut _ as isize);
    }
    list
}

struct Surface {
    dc: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
}
impl Drop for Surface {
    fn drop(&mut self) {
        unsafe {
            if !self.previous.is_null() {
                SelectObject(self.dc, self.previous);
            }
            DeleteDC(self.dc);
            if !self.bitmap.is_null() {
                DeleteObject(self.bitmap);
            }
        }
    }
}

fn bounds(hwnd: HWND) -> Option<[i32; 5]> {
    let mut r = RECT::default();
    unsafe {
        if GetWindowRect(hwnd, &mut r) == 0 {
            return None;
        }
        let dpi = GetDpiForWindow(hwnd) as i32;
        let w = r.right.checked_sub(r.left)?;
        let h = r.bottom.checked_sub(r.top)?;
        if dpi <= 0 || !(1..=8192).contains(&w) || !(1..=8192).contains(&h) || w * h > 16_000_000 {
            return None;
        }
        Some([r.left, r.top, w, h, dpi])
    }
}

fn pixels(hwnd: HWND) -> Option<Vec<u8>> {
    render(hwnd, PW_RENDERFULLCONTENT).or_else(|| render(hwnd, 0))
}
fn render(hwnd: HWND, flag: u32) -> Option<Vec<u8>> {
    let meta = bounds(hwnd)?;
    let [_, _, w, h, _] = meta;
    let mut info = BITMAPINFO::default();
    info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
    info.bmiHeader.biWidth = w;
    info.bmiHeader.biHeight = -h;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    let mut bits = null_mut();
    // A top-down 32-bit DIB has exactly width * 4 bytes per row.
    unsafe {
        let dc = CreateCompatibleDC(null_mut());
        if dc.is_null() {
            return None;
        }
        let mut s = Surface {
            dc,
            bitmap: null_mut(),
            previous: null_mut(),
        };
        s.bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
        if s.bitmap.is_null() || bits.is_null() {
            return None;
        }
        std::ptr::write_bytes(bits.cast::<u8>(), 0, (w * h * 4) as usize);
        s.previous = SelectObject(dc, s.bitmap);
        if s.previous.is_null()
            || PrintWindow(hwnd, dc, flag) == 0
            || GdiFlush() == 0
            || bounds(hwnd)? != meta
        {
            return None;
        }
        let bytes = std::slice::from_raw_parts(bits as *const u8, (w * h * 4) as usize);
        let mut result = Vec::with_capacity(bytes.len() + 20);
        for n in meta {
            result.extend(n.to_le_bytes())
        }
        let mut nonblack = false;
        for p in bytes.as_chunks::<4>().0 {
            nonblack |= p[0] | p[1] | p[2] != 0;
            result.extend_from_slice(&[p[2], p[1], p[0], 255]);
        }
        nonblack.then_some(result)
    }
}

// Test only our own offscreen, white Win32 STATIC control, never another application's window.
pub fn fixture() -> Option<Target> {
    unsafe {
        let hwnd = CreateWindowExW(
            WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            windows_sys::w!("STATIC"),
            windows_sys::w!("WinQ 测试窗口"),
            WS_POPUP | 6,
            -30000,
            40,
            96,
            64,
            null_mut(),
            null_mut(),
            null_mut(),
            null_mut(),
        );
        if hwnd.is_null() {
            return None;
        }
        let button = CreateWindowExW(
            0,
            windows_sys::w!("BUTTON"),
            windows_sys::w!("WinQ 确认"),
            WS_CHILD | WS_VISIBLE,
            8,
            8,
            80,
            24,
            hwnd,
            null_mut(),
            null_mut(),
            null_mut(),
        );
        let password = CreateWindowExW(
            0,
            windows_sys::w!("EDIT"),
            windows_sys::w!("fixture"),
            WS_CHILD | WS_VISIBLE | ES_PASSWORD as u32,
            8,
            36,
            80,
            20,
            hwnd,
            null_mut(),
            null_mut(),
            null_mut(),
        );
        if button.is_null() || password.is_null() {
            return None;
        }
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        UpdateWindow(hwnd);
        // Owned by the smoke-test event thread until its process exits.
        Some(Target {
            hwnd: hwnd as usize,
            pid: std::process::id(),
            title: "WinQ 测试窗口".into(),
        })
    }
}

pub fn helper(inspect: bool) -> Option<()> {
    // Limit child lifetime even if the parent exits during a blocked Win32 call.
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(8));
        std::process::exit(2);
    });
    // This process only handles one request and exits. No process-wide DPI change.
    if unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) }.is_null()
    {
        return None;
    }
    let mut request = String::new();
    std::io::stdin()
        .take(8192)
        .read_to_string(&mut request)
        .ok()?;
    let result = {
        let mut fields = request.splitn(3, '\n');
        let expected = Target {
            hwnd: fields.next()?.parse().ok()?,
            pid: fields.next()?.parse().ok()?,
            title: fields.next()?.into(),
        };
        let hwnd = expected.hwnd as HWND;
        if target(hwnd)? != expected {
            return None;
        }
        let before = bounds(hwnd)?;
        let mut data = pixels(hwnd)?;
        if inspect {
            if bounds(hwnd)? != before
                || target(hwnd)? != expected
                || !data.starts_with(
                    &before
                        .into_iter()
                        .flat_map(i32::to_le_bytes)
                        .collect::<Vec<_>>(),
                )
            {
                return None;
            }
            let extra = crate::inspect::inspect(windows::Win32::Foundation::HWND(hwnd), before)?;
            if bounds(hwnd)? != before {
                return None;
            }
            data.extend(extra);
        }
        if target(hwnd)? != expected {
            return None;
        }
        data
    };
    std::io::stdout().lock().write_all(&result).ok()
}
