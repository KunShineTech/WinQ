use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::OnceLock};

#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Config {
    pub method: String,
    pub endpoint: String,
    pub model: String,
    pub temperature: f64,
    pub max_tokens: u32,
    pub stream: bool,
    pub response_format: String,
    pub connect_timeout_seconds: u64,
    pub timeout_seconds: u64,
}

#[cfg(test)]
fn path() -> Result<PathBuf, String> {
    Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../openai.json"))
}
#[cfg(not(test))]
fn path() -> Result<PathBuf, String> {
    std::env::current_exe()
        .map(|exe| exe.with_file_name("openai.json"))
        .map_err(|_| "无法定位 openai.json".into())
}

pub fn config() -> Result<&'static Config, String> {
    static CONFIG: OnceLock<Result<Config, String>> = OnceLock::new();
    CONFIG
        .get_or_init(|| {
            let path = path()?;
            let text = std::fs::read_to_string(&path)
                .map_err(|e| format!("无法读取 {} ({e})", path.display()))?;
            parse_config(&text)
        })
        .as_ref()
        .map_err(Clone::clone)
}

pub(crate) fn parse_config(text: &str) -> Result<Config, String> {
    let c: Config = serde_json::from_str(text.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("openai.json 格式错误（行 {}，列 {}）", e.line(), e.column()))?;
    let url = reqwest::Url::parse(&c.endpoint).map_err(|_| "openai.json 的 endpoint 无效")?;
    let local = url
        .host_str()
        .and_then(|s| s.parse::<std::net::Ipv4Addr>().ok())
        .is_some_and(|ip| ip.is_private() || ip.is_loopback());
    if !local
        || url.scheme() != "http"
        || url.path() != "/v1/chat/completions"
        || url.port() == Some(0)
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.as_str() != c.endpoint
    {
        return Err("openai.json 需要局域网或回环 IPv4 的 HTTP /v1/chat/completions 地址".into());
    }
    if c.method != "POST" || c.stream || c.response_format != "json_schema" {
        return Err("openai.json 仅支持 POST、非流式和 json_schema".into());
    }
    if !super::valid_model(&c.model)
        || !(0.0..=2.0).contains(&c.temperature)
        || !(1..=65536).contains(&c.max_tokens)
        || !(1..=600).contains(&c.timeout_seconds)
        || !(1..=c.timeout_seconds).contains(&c.connect_timeout_seconds)
    {
        return Err("请检查 openai.json 中的模型、生成参数和超时".into());
    }
    Ok(c)
}
