use super::*;
use std::{
    io::{Read, Write},
    net::TcpListener,
    thread,
};

fn req() -> Request {
    Request {
        id: 1,
        frame: 3,
        goal: "写便签：采购｜咖啡".into(),
        provider: "ollama".into(),
        model: "sample:1b".into(),
        image: None,
    }
}

#[tokio::test]
async fn offline() {
    let mut r = req();
    r.provider = "demo".into();
    let p = Planner::default().propose(r).await.unwrap();
    assert_eq!(
        p.steps,
        [
            "点击 500 250",
            "输入 采购",
            "按键 Tab",
            "输入 咖啡",
            "按键 Enter"
        ]
    );
    assert_eq!((p.id, p.frame), (1, 3));
    assert!(demo("关闭电脑").is_err());
}

#[test]
fn unsafe_or_unstructured() {
    for raw in [
        r#"{"steps":["点击 1 2"],"approved":true}"#,
        r#"{"steps":[]}"#,
        r#"{"steps":["输入 文本；按键 Enter"]}"#,
        r#"{"steps":["输入 x\n按键 Tab"]}"#,
        r#"{"steps":["输入 文本","执行 calc"]}"#,
        r#"{"steps":["点击 1001 3"]}"#,
        r#"{"steps":["等待 0"]}"#,
        r#"{"steps":["输入 \u202ehi"]}"#,
        "按键 Enter",
        r#"[["点击 1 2"]]"#,
        r#"{"steps":["移动 0 0"],"steps":["按键 Tab"]}"#,
    ] {
        assert!(parse(&req(), raw).is_err(), "{raw}")
    }
    assert!(parse(&req(), &json!({"steps":vec!["按键 Tab";9]}).to_string()).is_err());
}
#[test]
fn private_by_default() {
    let mut r = req();
    let payload = payload(&r, None);
    assert!(payload["messages"][1].get("images").is_none());
    assert!(payload.get("tools").is_none());
    for m in ["x:cloud", "https://example.com", "", "a b"] {
        r.model = m.into();
        assert!(validate(&r).is_err());
    }
    r.model = "local".into();
    r.image = Some("invalid".into());
    assert!(validate(&r).is_err());
    r.provider = "demo".into();
    assert!(validate(&r).is_err());
}

// Ephemeral loopback fixture. No model, user data or fixed port required.
fn server(body: String, delay: u64) -> String {
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let url = format!("http://{}/api/chat", listener.local_addr().unwrap());
    thread::spawn(move || {
        let (mut s, _) = listener.accept().unwrap();
        let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
        let mut stream = std::io::BufReader::new(&mut s);
        let mut length = 0;
        let mut request_line = String::new();
        std::io::BufRead::read_line(&mut stream, &mut request_line).unwrap();
        loop {
            let mut line = String::new();
            if std::io::BufRead::read_line(&mut stream, &mut line).unwrap_or_default() == 0 {
                return;
            }
            if line == "\r\n" {
                break;
            }
            if let Some(value) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                length = value.trim().parse().unwrap();
            }
        }
        let mut bytes = vec![0u8; length];
        if stream.read_exact(&mut bytes).is_err() {
            return;
        }
        if request_line.contains("/v1/chat/completions") {
            assert_eq!(request_line.trim(), "POST /v1/chat/completions HTTP/1.1");
            let v: Value = serde_json::from_slice(&bytes).unwrap();
            let c = config().unwrap();
            assert_eq!(v["model"], c.model);
            assert_eq!(v["temperature"], c.temperature);
            assert_eq!(v["max_tokens"], c.max_tokens);
            assert_eq!(v["stream"], c.stream);
            assert_eq!(v["response_format"]["type"], c.response_format);
        }
        thread::sleep(Duration::from_millis(delay));
        if body.is_empty() {
            return;
        }
        let _=write!(s,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body);
    });
    url
}
fn reply() -> Value {
    json!({"done":true,"message":{"role":"assistant","content":"{\"steps\":[\"输入 你好\"]}"}})
}
#[tokio::test]
async fn visual_round_trip() {
    let mut r = req();
    r.image = Some("/9j/AA==".into());
    assert_eq!(payload(&r, None)["messages"][1]["images"][0], "/9j/AA==");
    let url = server(reply().to_string(), 0);
    assert_eq!(
        Planner::default()
            .run(r, &url, Duration::from_secs(3))
            .await
            .unwrap()
            .steps,
        ["输入 你好"]
    );
}

#[tokio::test]
async fn disconnect_timeout_and_recovery() {
    let p = Planner::default();
    let url = server(String::new(), 0);
    assert!(p
        .run(req(), &url, Duration::from_secs(2))
        .await
        .unwrap_err()
        .contains("连接"));
    let url = server(reply().to_string(), 500);
    assert!(p
        .run(req(), &url, Duration::from_millis(70))
        .await
        .unwrap_err()
        .contains("超时"));
    let url = server(reply().to_string(), 0);
    assert!(p.run(req(), &url, Duration::from_secs(2)).await.is_ok());
}
#[tokio::test]
async fn rejects_tools_truncation_and_large_replies() {
    let mut tool = reply();
    tool["message"]["tool_calls"] = json!([{"name":"approve"}]);
    let mut partial = reply();
    partial["done"] = json!(false);
    for body in [
        tool.to_string(),
        partial.to_string(),
        "x".repeat(LIMIT + 1),
        "not-json".into(),
    ] {
        let url = server(body, 0);
        assert!(Planner::default()
            .run(req(), &url, Duration::from_secs(3))
            .await
            .is_err());
    }
}
#[tokio::test]
async fn duplicate_and_cancel() {
    let p = Planner::default();
    let url = server(reply().to_string(), 500);
    let (first, ()) = tokio::join!(biased;p.run(req(),&url,Duration::from_secs(3)),async{
        p.cancel(99);
        assert!(p.propose(req()).await.unwrap_err().contains("已有"));
        p.cancel(1);
    });
    assert_eq!(first.unwrap_err(), CANCEL);
    let mut demo = req();
    demo.provider = "demo".into();
    demo.id = 2;
    assert!(p.propose(demo).await.is_ok());
}

#[tokio::test]
async fn redirect_is_not_followed() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let url = format!("http://{}/api/chat", listener.local_addr().unwrap());
    let location = server(reply().to_string(), 0);
    thread::spawn(move || {
        let (mut s, _) = listener.accept().unwrap();
        let mut data = [0; 4096];
        let _ = s.read(&mut data);
        let _=write!(s,"HTTP/1.1 307 Temporary Redirect\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    });
    let err = Planner::default()
        .run(req(), &url, Duration::from_secs(2))
        .await
        .unwrap_err();
    assert!(err.contains("307"), "{err}");
}

fn compatible() -> Request {
    Request {
        provider: "openai".into(),
        model: config().unwrap().model.clone(),
        ..req()
    }
}

#[test]
fn compatible_payload() {
    let mut r = compatible();
    let v = payload(&r, Some(config().unwrap()));
    assert_eq!(v["model"], config().unwrap().model);
    assert_eq!(v["messages"][1]["content"], r.goal);
    assert_eq!(v["response_format"]["type"], "json_schema");
    r.image = Some("/9j/AA==".into());
    assert_eq!(
        payload(&r, Some(config().unwrap()))["messages"][1]["content"][1]["image_url"]["url"],
        "data:image/jpeg;base64,/9j/AA=="
    );
    r.model.push_str("-other");
    assert!(validate(&r).is_err());
}

#[tokio::test]
async fn compatible_response() {
    let mut reply = json!({"choices":[{"finish_reason":"stop","message":{"role":"assistant","content":"{\"steps\":[\"输入 你好\"]}"}}]});
    let run =
        |value: &Value| server(value.to_string(), 0).replace("/api/chat", "/v1/chat/completions");
    let p = Planner::default();
    let t = Duration::from_secs(3);
    assert_eq!(
        p.run(compatible(), &run(&reply), t).await.unwrap().steps,
        ["输入 你好"]
    );
    reply["choices"][0]["finish_reason"] = json!("length");
    assert!(p.run(compatible(), &run(&reply), t).await.is_err());
    reply["choices"][0]["finish_reason"] = json!("stop");
    reply["choices"][0]["message"]["tool_calls"] = json!([{"name":"approve"}]);
    assert!(p.run(compatible(), &run(&reply), t).await.is_err());
}

#[tokio::test]
#[ignore = "explicit live LAN test using a synthetic text goal"]
async fn live_compatible() {
    let r = Request {
        goal: "创建便签，标题为 WinQ 测试，然后保存。".into(),
        ..compatible()
    };
    let plan = Planner::default().propose(r).await.unwrap();
    println!("Validated: {:?}", plan.steps);
    assert_eq!(plan.forecast.notes, ["已保存 1　WinQ 测试"]);
}

#[test]
fn config_validation() {
    let mut v = json!(config().unwrap());
    v["endpoint"] = json!("http://127.0.0.1:8080/v1/chat/completions");
    v["model"] = json!("test/model");
    v["max_tokens"] = json!(123);
    let c = config::parse_config(&v.to_string()).unwrap();
    let body = payload(&compatible(), Some(&c));
    assert_eq!(body["model"], "test/model");
    assert_eq!(body["max_tokens"], 123);
    for (k, value) in [
        ("endpoint", json!("http://8.8.8.8/v1/chat/completions")),
        ("stream", json!(true)),
        ("method", json!("GET")),
        ("timeout_seconds", json!(0)),
        ("model", json!("")),
        ("extra", json!(0)),
    ] {
        let mut bad = v.clone();
        bad[k] = value;
        assert!(config::parse_config(&bad.to_string()).is_err());
    }
}

#[tokio::test]
#[ignore = "explicit LAN vision check with a synthetic solid-color JPEG"]
async fn live_visual() {
    let r = Request {
        goal: "识别附图的主色。用中文颜色名称作为便签标题，输入后按 Enter 保存。".into(),
        image: Some(include_str!("blue.jpg.b64").trim().into()),
        ..compatible()
    };
    let p = Planner::default().propose(r).await.unwrap();
    println!("Validated: {:?}", p.steps);
    assert!(p
        .steps
        .iter()
        .any(|s| s.starts_with("输入 ") && s.contains('蓝')));
    assert_eq!(p.steps.last().unwrap(), "按键 Enter");
    assert!(p.forecast.notes.len() == 1 && p.forecast.notes[0].contains("蓝"));
}

#[tokio::test]
#[ignore = "explicit LAN test using two synthetic digit groups"]
async fn live_spatial_text() {
    let request = Request {
        goal: "读取图中右侧蓝色的四位数字作为便签标题，左侧红色的四位数字作为正文。每个字段只输入四位数字，最后按 Enter 保存。".into(),
        image: Some(include_str!("digits.jpg.b64").trim().into()),
        ..compatible()
    };
    let plan = Planner::default().propose(request).await.unwrap();
    println!("Validated: {:?}", plan.steps);
    assert_eq!(plan.forecast.notes, ["已保存 1　7359 · 4821"]);
}
