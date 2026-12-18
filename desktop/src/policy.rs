//! Volatile capability checks. Log only constant labels and decisions.
use std::{
    collections::VecDeque,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Manager, WebviewWindow};
#[derive(Clone, Copy)]
pub enum Feature {
    Window,
    Voice,
    Model,
    Image,
    Names,
    Lab,
}
const LABELS: [&str; 6] = [
    "窗口读取",
    "语音输入",
    "模型连接",
    "附图发送",
    "控件名称发送",
    "隔离执行",
];
pub struct Policy {
    allow: [bool; 6],
    events: VecDeque<String>,
}
impl Default for Policy {
    fn default() -> Self {
        Self {
            allow: [true; 6],
            events: VecDeque::new(),
        }
    }
}
impl Policy {
    fn log(&mut self, label: &str) {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        if self.events.len() >= 40 {
            self.events.pop_front();
        }
        self.events.push_back(format!("{now} {label}"));
    }
}
pub fn require(window: &WebviewWindow, feature: Feature) -> Result<(), String> {
    let policy = window.state::<Mutex<Policy>>();
    let mut p = policy.lock().map_err(|_| "权限不可用")?;
    let i = feature as usize;
    let allowed = p.allow[i];
    let label = LABELS[i];
    p.log(&format!(
        "{} · {label}",
        if allowed { "允许" } else { "阻止" }
    ));
    if allowed {
        Ok(())
    } else {
        Err(format!("{label}已关闭，请在工作台「会话权限」中启用"))
    }
}
#[tauri::command]
pub fn access(
    window: WebviewWindow,
    allow: Option<[bool; 6]>,
    clear: bool,
) -> Result<serde_json::Value, String> {
    if window.label() != "main" {
        return Err("仅工作台可更改权限".into());
    }
    let policy = window.state::<Mutex<Policy>>();
    let mut p = policy.lock().map_err(|_| "权限不可用")?;
    if clear {
        p.events.clear()
    }
    if let Some(flags) = allow {
        for (i, value) in flags.into_iter().enumerate() {
            if p.allow[i] != value {
                p.allow[i] = value;
                p.log(&format!(
                    "{} · {}",
                    if value { "启用" } else { "关闭" },
                    LABELS[i]
                ));
            }
        }
        if !flags[5] {
            window.state::<crate::lab::Lab>().halt();
        }
    }
    Ok(serde_json::json!({"labels":LABELS,"allow":p.allow,"events":p.events}))
}
