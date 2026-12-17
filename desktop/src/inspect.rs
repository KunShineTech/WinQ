//! Read-only UI Automation snapshot inside the disposable capture process.
use serde_json::json;
use windows::Win32::{
    Foundation::HWND,
    System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    },
    UI::Accessibility::{CUIAutomation, IUIAutomation},
};

const LIMIT: usize = 160;
const DEPTH: usize = 10;
pub const MAX_EXTRA: usize = 256 * 1024;

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

pub fn inspect(hwnd: HWND, [left, top, width, height, _]: [i32; 5]) -> Option<Vec<u8>> {
    // All COM interfaces stay on this thread and drop before the apartment.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
        let _apt = Apartment;
        let automation: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()?;
        let walker = automation.ControlViewWalker().ok()?;
        let root = automation.ElementFromHandle(hwnd).ok()?;
        let mut stack = vec![(root, 0usize)];
        let mut rows = Vec::new();
        let mut visited = 0;
        let mut limited = false;
        while let Some((node, depth)) = stack.pop() {
            if visited >= LIMIT {
                limited = true;
                break;
            }
            visited += 1;
            if depth > 0 {
                if let Ok(next) = walker.GetNextSiblingElement(&node) {
                    stack.push((next, depth))
                }
            }
            // Never ask a password field or its descendants for a name.
            if !matches!(node.CurrentIsPassword(),Ok(v) if !v.as_bool()) {
                continue;
            }
            if depth < DEPTH {
                if let Ok(child) = walker.GetFirstChildElement(&node) {
                    stack.push((child, depth + 1))
                }
            } else {
                limited = true
            }
            let Ok(r) = node.CurrentBoundingRectangle() else {
                continue;
            };
            let x = r.left.saturating_sub(left).max(0);
            let y = r.top.saturating_sub(top).max(0);
            let right = r.right.saturating_sub(left).min(width);
            let bottom = r.bottom.saturating_sub(top).min(height);
            if right <= x || bottom <= y {
                continue;
            }
            let name = node
                .CurrentName()
                .map(|s| s.to_string())
                .unwrap_or_default();
            let name: String = name
                .chars()
                .filter(|c| {
                    !c.is_control() && !matches!(c,'\u{202a}'..='\u{202e}'|'\u{2066}'..='\u{2069}')
                })
                .take(96)
                .collect();
            let kind = node.CurrentControlType().map(|id| id.0).unwrap_or(0);
            let enabled = node.CurrentIsEnabled().is_ok_and(|v| v.as_bool());
            rows.push(json!({"name":name,"kind":kind,"depth":depth,"enabled":enabled,"rect":[x,y,right-x,bottom-y]}));
        }
        let data = serde_json::to_vec(&json!({"rows":rows,"limited":limited})).ok()?;
        (data.len() <= MAX_EXTRA).then_some(data)
    }
}
