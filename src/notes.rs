//! Deterministic model of the isolated note controls. No OS or model access.
use crate::Step;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    field: Option<String>,
    title: String,
    body: String,
    clipboard: String,
    saved: Vec<String>,
    dot: Option<[u16; 2]>,
    scroll: i32,
}

impl Default for Snapshot {
    fn default() -> Self {
        Self {
            field: Some("title".into()),
            title: String::new(),
            body: String::new(),
            clipboard: String::new(),
            saved: vec![],
            dot: None,
            scroll: 0,
        }
    }
}

impl Snapshot {
    fn selected(&mut self) -> Result<&mut String, String> {
        match self.field.as_deref() {
            Some("title") => Ok(&mut self.title),
            Some("body") => Ok(&mut self.body),
            _ => Err("没有选中输入框".into()),
        }
    }
    // Scroll distance depends on layout. Require actual movement in the requested direction.
    fn advance(&mut self, s: &Step, scroll: Option<i32>) -> Result<(), String> {
        match s.kind {
            "wait" => (),
            "move" | "click" => {
                self.dot = s.point;
                if s.kind == "click" {
                    let [_, y] = s.point.ok_or("缺少坐标")?;
                    self.field = Some(if y < 500 { "title" } else { "body" }.into());
                }
            }
            "text" => self.selected()?.push_str(&s.detail),
            "scroll" => {
                let down = s.title == "向下滚动";
                let next = scroll.unwrap_or_else(|| {
                    if down {
                        self.scroll.saturating_add(1)
                    } else {
                        self.scroll.saturating_sub(1)
                    }
                });
                if next < 0 || (down && next <= self.scroll) || (!down && next >= self.scroll) {
                    return Err("列表未按预期方向滚动".into());
                }
                self.scroll = next;
            }
            "key" => match s.detail.as_str() {
                "Tab" => {
                    self.field = Some(
                        if self.field.as_deref() == Some("title") {
                            "body"
                        } else {
                            "title"
                        }
                        .into(),
                    )
                }
                "Esc" => self.field = None,
                "Ctrl+C" => {
                    let value = self.selected()?.clone();
                    if value.is_empty() {
                        return Err("不能复制空字段".into());
                    }
                    self.clipboard = value;
                }
                "Ctrl+V" => {
                    let value = self.clipboard.clone();
                    if value.is_empty() {
                        return Err("内部缓冲区为空".into());
                    }
                    self.selected()?.push_str(&value);
                }
                "Enter" => {
                    let note = [self.title.as_str(), self.body.as_str()]
                        .into_iter()
                        .filter(|v| !v.is_empty())
                        .collect::<Vec<_>>()
                        .join(" · ");
                    if note.is_empty() {
                        return Err("不能保存空便签".into());
                    }
                    self.saved
                        .insert(0, format!("已保存 {}　{}", self.saved.len() + 1, note));
                    self.title.clear();
                    self.body.clear();
                    self.scroll = 0;
                    self.field = Some("title".into());
                }
                _ => return Err("未知按键".into()),
            },
            _ => return Err("未知动作".into()),
        }
        Ok(())
    }

    pub(crate) fn verify(&self, step: &Step, actual: &Self) -> bool {
        let mut expected = self.clone();
        expected.advance(step, Some(actual.scroll)).is_ok()
            && expected == *actual
            && (step.kind == "wait" || self != actual)
    }
}

#[derive(Serialize, Debug)]
pub struct Forecast {
    pub notes: Vec<String>,
    pub title: String,
    pub body: String,
}

pub fn forecast(steps: &[Step]) -> Result<Forecast, String> {
    forecast_from(Snapshot::default(), steps)
}
pub(crate) fn forecast_from(mut state: Snapshot, steps: &[Step]) -> Result<Forecast, String> {
    for (index, step) in steps.iter().enumerate() {
        let old = state.clone();
        state
            .advance(step, None)
            .map_err(|e| format!("第 {} 步：{e}", index + 1))?;
        if step.kind != "wait" && old == state {
            return Err(format!("第 {} 步预计无效果，请修改指令", index + 1));
        }
    }
    state.saved.reverse();
    Ok(Forecast {
        notes: state.saved,
        title: state.title,
        body: state.body,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plan;
    #[test]
    fn predicts_saved_and_unsaved() {
        let f = forecast(
            &plan("输入 一；按键 Ctrl+C；按键 Tab；按键 Ctrl+V；按键 Enter；输入 二").unwrap(),
        )
        .unwrap();
        assert_eq!(f.notes, ["已保存 1　一 · 一"]);
        assert_eq!(f.title, "二");
    }
    #[test]
    fn rejects_dead_ends() {
        for spec in [
            "按键 Enter",
            "按键 Esc；输入 x",
            "按键 Ctrl+V",
            "点击 5 2；点击 5 2",
            "向上滚动",
        ] {
            assert!(forecast(&plan(spec).unwrap()).is_err(), "{spec}");
        }
    }
    #[test]
    fn unrelated_changes_cannot_confirm() {
        let state = Snapshot::default();
        let step = &plan("输入 一").unwrap()[0];
        let mut actual = state.clone();
        actual.body = "一".into();
        assert!(!state.verify(step, &actual));
        actual.title = "一".into();
        assert!(!state.verify(step, &actual));
        actual.body.clear();
        assert!(state.verify(step, &actual));
    }
    #[test]
    fn scroll_and_wait() {
        let state = Snapshot {
            scroll: 45,
            ..Default::default()
        };
        let s = plan("向下滚动；向上滚动；等待 500").unwrap();
        let after = Snapshot {
            scroll: 100,
            ..state.clone()
        };
        assert!(state.verify(&s[0], &after));
        assert!(!state.verify(&s[1], &after));
        assert!(!state.verify(&s[2], &after));
        assert!(state.verify(&s[2], &state));
    }
}

#[cfg(test)]
mod feedback_tests {
    use super::*;
    use crate::execution::Session;
    use std::time::Instant;
    #[test]
    fn verified_session_finishes_only_on_matching_content() {
        let t = Instant::now();
        for matches in [false, true] {
            let mut session = Session::new(1, "输入 羽令；按键 Enter", t).unwrap();
            session.approve(1, 0, true, t).unwrap();
            let actual = Snapshot {
                title: "羽令".into(),
                ..Default::default()
            };
            session.verify_result(1, 0, true, actual, t).unwrap();
            session.approve(1, 1, true, t).unwrap();
            let mut result = Snapshot::default();
            result.saved.push(
                if matches {
                    "已保存 1　羽令"
                } else {
                    "已保存 1　其他"
                }
                .into(),
            );
            assert_eq!(
                session.verify_result(1, 1, true, result, t).is_ok(),
                matches
            );
            assert!(session.approve(1, 1, true, t).is_err());
        }
    }
}
