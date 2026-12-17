//! WinQ's deterministic preview engine. No OS input or network access.
pub mod execution;
pub mod notes;
use serde::Serialize;

pub const MAX_STEPS: usize = 8;
const MAX_WAIT_MS: u32 = 5000;
const HELP: &str = "支持 点击、移动、输入、按键、等待、向上滚动、向下滚动";

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Step {
    pub title: String,
    pub detail: String,
    pub duration_ms: u32,
    pub point: Option<[u16; 2]>,
    pub kind: &'static str,
}

impl Step {
    fn new(title: &str, detail: String, kind: &'static str) -> Self {
        Self {
            title: title.into(),
            detail,
            kind,
            point: None,
            duration_ms: 650,
        }
    }
}

fn parse(line: &str) -> Result<Step, &'static str> {
    let (verb, args) = line.split_once(char::is_whitespace).unwrap_or((line, ""));
    let args = args.trim();
    match verb {
        "点击" | "移动" => {
            let error = "请填写两个 0–1000 的整数坐标，例如 点击 500 320";
            let coords = args.replace(['，', ','], " ");
            let mut parts = coords.split_whitespace();
            let mut coord = || {
                parts
                    .next()
                    .and_then(|s| s.parse::<u16>().ok())
                    .filter(|&n| n <= 1000)
                    .ok_or(error)
            };
            let point = [coord()?, coord()?];
            if parts.next().is_some() {
                return Err(error);
            }
            let mut s = Step::new(
                verb,
                format!("X {}  ·  Y {}", point[0], point[1]),
                if verb == "点击" { "click" } else { "move" },
            );
            s.point = Some(point);
            Ok(s)
        }
        "输入" => {
            if args.is_empty() || args.chars().count() > 200 || args.chars().any(char::is_control) {
                return Err("输入内容须为 1–200 个可见字符");
            }
            Ok(Step::new(verb, args.into(), "text"))
        }
        "按键" => {
            let key = match args.to_ascii_lowercase().as_str() {
                "enter" | "回车" => "Enter",
                "tab" => "Tab",
                "esc" => "Esc",
                "ctrl+c" => "Ctrl+C",
                "ctrl+v" => "Ctrl+V",
                _ => return Err("支持 Enter、Tab、Esc、Ctrl+C、Ctrl+V"),
            };
            Ok(Step::new(verb, key.into(), "key"))
        }
        "向上滚动" | "向下滚动" if args.is_empty() => {
            Ok(Step::new(verb, "一屏".into(), "scroll"))
        }
        "等待" => {
            let ms = args
                .parse::<u32>()
                .ok()
                .filter(|&v| (100..=MAX_WAIT_MS).contains(&v))
                .ok_or("等待时间须为 100–5000 毫秒")?;
            let mut step = Step::new(verb, format!("{ms} ms"), "wait");
            step.duration_ms = ms;
            Ok(step)
        }
        _ => Err(HELP),
    }
}

/// Return a complete preview or an error, never a partial batch.
pub fn plan(input: &str) -> Result<Vec<Step>, String> {
    if input.len() > 8192 {
        return Err("指令过长，请缩短后重试".into());
    }
    let mut steps = vec![];
    for s in input
        .split(['；', ';', '\n'])
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if steps.len() == MAX_STEPS {
            return Err("每批最多 8 步".into());
        }
        steps.push(parse(s).map_err(|e| format!("第 {} 步 · {e}", steps.len() + 1))?);
    }
    if steps.is_empty() {
        Err("请先输入指令".into())
    } else {
        Ok(steps)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mixed() {
        let p = plan("移动 0，1000；点击 500 320; 输入 羽令 WinQ\r\n等待 300；按键 回车").unwrap();
        assert_eq!(p.len(), 5);
        assert_eq!(p[0].point, Some([0, 1000]));
        assert_eq!(p[1].kind, "click");
        assert_eq!(p[2].detail, "羽令 WinQ");
        assert_eq!(p[3].duration_ms, 300);
        assert_eq!(p[4].detail, "Enter");
    }
    #[test]
    fn rejects_bad_coords() {
        for a in [
            "点击 -1 1",
            "移动 1 1001",
            "点击 1",
            "点击 1 2 3",
            "移动 1.5 5",
        ] {
            assert!(plan(a).is_err())
        }
    }
    #[test]
    fn rejects_whole_batch() {
        assert!(plan("输入 hi；运行 calc")
            .unwrap_err()
            .starts_with("第 2 步"));
    }
    #[test]
    fn bounded() {
        assert_eq!(plan(&"向上滚动;".repeat(8)).unwrap().len(), 8);
        assert!(plan(&"向下滚动;".repeat(9)).is_err());
        assert!(plan("； \r\n").is_err());
        assert!(plan(&" ".repeat(8193)).is_err());
    }
    #[test]
    fn wait_bounds() {
        for ms in [99, 100, 5000, 5001] {
            assert_eq!(
                plan(&format!("等待 {ms}")).is_ok(),
                (100..=5000).contains(&ms)
            )
        }
    }
    #[test]
    fn restricts_keys_and_text() {
        assert!(plan("按键 Alt+F4").is_err());
        assert!(plan("输入").is_err());
        assert!(plan(&format!("输入 {}", "中".repeat(201))).is_err());
        assert_eq!(plan("输入 <div>").unwrap()[0].detail, "<div>");
    }
}
