// The relay accepts only encrypted parcels. Board and file APIs are not involved.
use crate::secrets;
use serde_json::{json, Value};
use std::time::Duration;

// The bundled binary does not inherit shell proxy variables. Honour an
// enabled macOS HTTPS proxy for this client only, without modifying the OS.
#[cfg(target_os = "macos")]
fn system_proxy() -> Option<reqwest::Proxy> {
    let output = std::process::Command::new("/usr/sbin/scutil")
        .arg("--proxy")
        .output()
        .ok()?;
    let settings = String::from_utf8(output.stdout).ok()?;
    let read = |key: &str| {
        settings
            .lines()
            .filter_map(|line| line.trim().split_once(" : "))
            .find(|(field, _)| *field == key)
            .map(|(_, v)| v)
    };
    if read("HTTPSEnable")? != "1" {
        return None;
    }
    let host = read("HTTPSProxy")?;
    let port = read("HTTPSPort")?.parse::<u16>().ok()?;
    reqwest::Proxy::https(format!("http://{host}:{port}")).ok()
}

const ACCOUNT: &str = "lumen-text-relay.v1";

fn valid_site(site: &str) -> bool {
    let Some(host) = site
        .strip_prefix("https://")
        .and_then(|s| s.strip_suffix(".workers.dev"))
    else {
        return false;
    };
    host.split('.').count() == 2
        && host.split('.').all(|part| {
            !part.is_empty()
                && part.len() <= 63
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part
                    .bytes()
                    .all(|x| x.is_ascii_lowercase() || x.is_ascii_digit() || x == b'-')
        })
}

// Optional first launch by the owner tool. The process gets a short-lived
// single-use invitation only. Normal launches have no bootstrap credentials.
#[tauri::command]
pub fn relay_bootstrap() -> Option<String> {
    static TAKEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    let code = std::env::var("LUMEN_RELAY_PAIR").ok()?;
    if code.len() != 20
        || !code
            .bytes()
            .all(|v| v.is_ascii_uppercase() || v.is_ascii_digit())
        || TAKEN.swap(true, std::sync::atomic::Ordering::AcqRel)
    {
        return None;
    }
    Some(code)
}

#[tauri::command]
pub async fn relay_session() -> Result<Option<String>, String> {
    secrets::get_secret(ACCOUNT)
}

#[tauri::command]
pub async fn relay_save(value: Option<String>) -> Result<(), String> {
    match value {
        None => secrets::delete_secret(ACCOUNT),
        Some(v) => {
            let data: Value = serde_json::from_str(&v).map_err(|_| "连接信息无效")?;
            if v.len() > 1024
                || !valid_site(data["site"].as_str().unwrap_or(""))
                || data["seed"].as_str().map(str::len) != Some(43)
            {
                return Err("连接信息无效".into());
            }
            secrets::set_secret(ACCOUNT, &v)
        }
    }
}

fn route(path: &str, post: bool) -> bool {
    if post {
        return matches!(
            path,
            "claim"
                | "pair"
                | "cancel"
                | "notes"
                | "copied"
                | "delete"
                | "request"
                | "wait"
                | "review"
                | "approve"
        );
    }
    path.strip_prefix("notes?v=")
        .is_some_and(|v| v.parse::<i64>().is_ok())
}

#[tauri::command]
pub async fn relay_call(
    site: String,
    path: String,
    token: String,
    data: Option<Value>,
) -> Result<Value, String> {
    if !valid_site(&site) || !route(&path, data.is_some()) || path.len() > 50 {
        return Err("快传地址错误".into());
    }
    if !matches!(path.as_str(), "claim" | "request" | "wait") {
        let saved = relay_session().await?.ok_or("设备尚未连接")?;
        let stored: Value = serde_json::from_str(&saved).map_err(|_| "连接信息无效")?;
        if stored["site"] != site || token.len() != 64 {
            return Err("快传地址不匹配".into());
        }
    } else if !token.is_empty() {
        return Err("配对参数无效".into());
    }
    static CLIENT: once_cell::sync::Lazy<Result<reqwest::Client, reqwest::Error>> =
        once_cell::sync::Lazy::new(|| {
            let client = reqwest::Client::builder();
            #[cfg(target_os = "macos")]
            let client = match system_proxy() {
                Some(proxy) => client.proxy(proxy),
                None => client,
            };
            client
                .redirect(reqwest::redirect::Policy::none())
                .timeout(Duration::from_secs(15))
                .build()
        });
    let client = CLIENT.as_ref().map_err(|_| "网络不可用")?;
    let url = format!("{site}/api/{path}");
    let mut request = if let Some(body) = data {
        if body.to_string().len() > 36000 {
            return Err("内容过长".into());
        }
        client.post(url).json(&body)
    } else {
        client.get(url)
    };
    if !token.is_empty() {
        request = request.bearer_auth(token);
    }
    let mut response = request.send().await.map_err(|_| "无法连接快传")?;
    let status = response.status().as_u16();
    let mut output = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "接收中断")? {
        if output.len() + chunk.len() > 5 * 1024 * 1024 {
            return Err("快传响应过大".into());
        }
        output.extend_from_slice(&chunk);
    }
    let body = if status == 200 {
        serde_json::from_slice::<Value>(&output).map_err(|_| "快传响应无效")?
    } else {
        Value::Null
    };
    Ok(json!({"status":status,"body":body}))
}

#[tauri::command]
pub async fn relay_copy(text: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::{
            io::Write,
            process::{Command, Stdio},
        };
        if text.is_empty() || text.len() > 2 * 1024 * 1024 {
            return Err("复制内容为空或过长".into());
        }
        let mut child = Command::new("/usr/bin/pbcopy")
            .env("LC_ALL", "en_US.UTF-8")
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|_| "剪贴板不可用")?;
        let wrote = child
            .stdin
            .take()
            .is_some_and(|mut input| input.write_all(text.as_bytes()).is_ok());
        if wrote && child.wait().is_ok_and(|s| s.success()) {
            return Ok(());
        }
        let _ = child.wait();
        Err("写入剪贴板失败".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = text;
        Err("请在页面上复制".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    #[ignore = "explicit smoke test of an existing endpoint, no credentials"]
    async fn reach_worker() {
        let site = std::env::var("LUMEN_RELAY_PROBE").unwrap();
        let reply = relay_call(site, "claim".to_string(), String::new(), Some(json!({})))
            .await
            .unwrap();
        assert_eq!(reply["status"], 400);
    }
    #[test]
    fn restrict_relay_routes() {
        assert!(valid_site("https://inbox.user.workers.dev"));
        for host in [
            "http://inbox.user.workers.dev",
            "https://127.0.0.1",
            "https://a.b.workers.dev@x.workers.dev",
            "https://foo.user.workers.dev/../x",
        ] {
            assert!(!valid_site(host));
        }
        for action in ["request", "wait", "review", "approve"] {
            assert!(route(action, true));
            assert!(!route(action, false));
        }
        assert!(route("notes?v=-1", false));
        assert!(!route("notes?v=1&x=2", false));
        assert!(!route("../admin", true));
    }
}
