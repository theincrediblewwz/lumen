//! Local Markdown exchange with TextCompare. The WebView never handles reply credentials.
mod discovery;
mod http;
pub(crate) mod review;
mod store;

use crate::commands;
use hyper::StatusCode;
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use std::{
    io::ErrorKind,
    net::{Ipv4Addr, TcpListener},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State};

pub(crate) const TRANSFER_KEY: &str = "markdownBridgeTransferId";
const PATH: &str = "/api/markdown-bridge/v1";
const PROTOCOL: &str = "textcompare-lumen-markdown";
const LUMEN_PORT: u16 = 4388;
const TEXTCOMPARE_PORT: u16 = 4387;
const DOCUMENT_LIMIT: usize = 5 * 1024 * 1024;
const BODY_LIMIT: usize = 32 * 1024 * 1024;
const ACK_LIMIT: usize = 16 * 1024;

#[derive(Clone, Copy, Debug)]
struct BridgeError {
    status: StatusCode,
    message: &'static str,
}

impl BridgeError {
    const fn new(status: StatusCode, message: &'static str) -> Self {
        Self { status, message }
    }
    const fn invalid() -> Self {
        Self::new(StatusCode::BAD_REQUEST, "联动编号、稿件或回传信息无效")
    }
    const fn storage() -> Self {
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "联动记录暂时无法保存，请重试",
        )
    }
    fn message(self) -> String {
        self.message.into()
    }
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Document {
    name: String,
    text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DraftRequest {
    transfer_id: String,
    document: Document,
    #[serde(skip_serializing_if = "Option::is_none")]
    reply: Option<Reply>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DraftReceipt {
    transfer_id: String,
    accepted: bool,
    editor_url: String,
    opened_in_desktop: bool,
}

impl DraftReceipt {
    fn validate(&self, port: u16, transfer: &str) -> Result<(), BridgeError> {
        let expected = format!("http://127.0.0.1:{port}/#editor/lumen/{transfer}");
        if !self.accepted || self.transfer_id != transfer || self.editor_url != expected {
            return Err(BridgeError::new(
                StatusCode::BAD_GATEWAY,
                "TextCompare 返回的编辑地址与本次稿件不匹配",
            ));
        }
        Ok(())
    }
}

impl Document {
    fn validate(&self) -> Result<(), BridgeError> {
        if self.text.len() > DOCUMENT_LIMIT {
            return Err(BridgeError::new(
                StatusCode::PAYLOAD_TOO_LARGE,
                "联动 Markdown 大小上限为 5 MiB",
            ));
        }
        if self.text.contains('\0')
            || self.name.encode_utf16().count() > 255
            || self
                .name
                .chars()
                .any(|c| c.is_control() || matches!(c, '/' | '\\'))
            || !self
                .name
                .get(self.name.len().saturating_sub(3)..)
                .is_some_and(|suffix| suffix.eq_ignore_ascii_case(".md"))
        {
            return Err(BridgeError::invalid());
        }
        Ok(())
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Reply {
    url: String,
    token: String,
}

impl Reply {
    fn port(&self) -> Result<u16, BridgeError> {
        local_port(&self.url, &format!("{PATH}/return")).ok_or_else(BridgeError::invalid)
    }

    fn validate(&self) -> Result<u16, BridgeError> {
        if self.token.len() != 43
            || !self
                .token
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        {
            return Err(BridgeError::invalid());
        }
        self.port()
    }
}

fn local_port(url: &str, path: &str) -> Option<u16> {
    let (port, actual_path) = url.strip_prefix("http://127.0.0.1:")?.split_once('/')?;
    if actual_path != path.strip_prefix('/')?
        || port.starts_with('0')
        || port.is_empty()
        || port.len() > 5
        || !port.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    port.parse().ok()
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ImportRequest {
    transfer_id: String,
    document: Document,
    reply: Reply,
}

impl ImportRequest {
    fn validate(&self) -> Result<u16, BridgeError> {
        if !valid_id(&self.transfer_id) {
            return Err(BridgeError::invalid());
        }
        self.document.validate()?;
        self.reply.validate()
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReturnRequest {
    transfer_id: String,
    return_id: String,
    document: Document,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Comparison {
    transfer_id: String,
    return_id: String,
    comparison_url: String,
    opened_in_desktop: bool,
}

impl Comparison {
    fn url(port: u16, transfer: &str, id: &str) -> String {
        format!("http://127.0.0.1:{port}/#lumen/{transfer}/{id}")
    }

    fn validate(&self, port: u16, transfer: &str, id: &str) -> Result<(), BridgeError> {
        if self.transfer_id != transfer
            || self.return_id != id
            || !valid_id(transfer)
            || !valid_id(id)
            || self.comparison_url != Self::url(port, transfer, id)
        {
            return Err(BridgeError::new(
                StatusCode::BAD_GATEWAY,
                "TextCompare 返回的对比地址与本次回传不匹配",
            ));
        }
        Ok(())
    }

    fn recorded_port(&self, transfer: &str) -> Result<u16, BridgeError> {
        let port = local_port(
            &self.comparison_url,
            &format!("/#lumen/{transfer}/{}", self.return_id),
        )
        .ok_or_else(BridgeError::invalid)?;
        self.validate(port, transfer, &self.return_id)?;
        Ok(port)
    }

    fn at_port(mut self, port: u16) -> Self {
        self.comparison_url = Self::url(port, &self.transfer_id, &self.return_id);
        self.opened_in_desktop = false;
        self
    }
}

fn valid_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_digit() || (b'a'..=b'f').contains(&b),
        })
}

fn new_uuid() -> Result<String, BridgeError> {
    let mut bytes = [0u8; 16];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| BridgeError::storage())?;
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    Ok(bytes
        .iter()
        .enumerate()
        .fold(String::with_capacity(36), |mut id, (index, byte)| {
            if matches!(index, 4 | 6 | 8 | 10) {
                id.push('-');
            }
            use std::fmt::Write;
            let _ = write!(id, "{byte:02x}");
            id
        }))
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BoardTarget {
    project_id: String,
    board_id: String,
    scope: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IncomingBoard {
    target: BoardTarget,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    review_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LinkStatus {
    linked: bool,
    pending: bool,
    comparison: Option<Comparison>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Check {
    online: bool,
    message: String,
    listener_port: Option<u16>,
    listener_problem: Option<String>,
}

#[derive(Clone)]
pub(crate) struct Bridge {
    client: Result<reqwest::Client, String>,
    inbox: Arc<Mutex<Vec<IncomingBoard>>>,
    outgoing: Arc<tokio::sync::Mutex<()>>,
    listener: Result<u16, String>,
    textcompare_port: Option<u16>,
    discovery: discovery::Discovery,
}

impl Bridge {
    fn client(&self) -> Result<&reqwest::Client, BridgeError> {
        self.client.as_ref().map_err(|_| {
            BridgeError::new(StatusCode::SERVICE_UNAVAILABLE, "本机联动客户端无法启动")
        })
    }

    async fn textcompare_endpoint(&self, hint: Option<u16>) -> Result<(u16, bool), BridgeError> {
        let client = self.client()?;
        if let Some(port) = self.textcompare_port {
            return Ok((port, http::check_peer(client, port).await?));
        }
        #[cfg(target_os = "macos")]
        {
            let mut discovery_error = None;
            // A freshly restarted peer can still be publishing its new port.
            for delay in [0, 150] {
                if delay > 0 {
                    tokio::time::sleep(std::time::Duration::from_millis(delay)).await;
                }
                if let Some(port) = self.discovery.textcompare_port().await {
                    match http::check_peer(client, port).await {
                        Ok(accepts_drafts) => return Ok((port, accepts_drafts)),
                        Err(error) => discovery_error = Some(error),
                    }
                }
            }
            if let Some(error) = discovery_error {
                return Err(error);
            }
        }
        let port = hint
            .or_else(|| (!self.discovery.isolated()).then_some(TEXTCOMPARE_PORT))
            .ok_or(BridgeError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "TextCompare 没有打开，请打开后再试",
            ))?;
        Ok((port, http::check_peer(client, port).await?))
    }

    pub(crate) fn start(app: AppHandle) -> Self {
        let port = std::env::var("LUMEN_MARKDOWN_BRIDGE_PORT")
            .ok()
            .and_then(|value| value.parse().ok())
            .unwrap_or(LUMEN_PORT);
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
            .or_else(|error| {
                if cfg!(target_os = "macos") && error.kind() == ErrorKind::AddrInUse {
                    TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
                } else {
                    Err(error)
                }
            })
            .and_then(|listener| {
                listener.set_nonblocking(true)?;
                Ok(listener)
            });
        let bridge = Self {
            client: http::client().map_err(|_| "本机联动客户端无法启动".into()),
            inbox: Arc::new(Mutex::new(Vec::new())),
            outgoing: Arc::new(tokio::sync::Mutex::new(())),
            listener: listener
                .as_ref()
                .ok()
                .and_then(|listener| listener.local_addr().ok())
                .map(|addr| addr.port())
                .ok_or_else(|| format!("Lumen 无法监听本机端口 {port}，请检查端口占用")),
            textcompare_port: std::env::var("LUMEN_TEXTCOMPARE_PORT")
                .ok()
                .and_then(|value| value.parse().ok())
                .filter(|port| *port != 0),
            discovery: discovery::Discovery::from_env(),
        };
        if let (Ok(listener), Ok(port)) = (listener, bridge.listener.clone()) {
            let bridge = bridge.clone();
            tauri::async_runtime::spawn(async move {
                http::serve(listener, port, bridge, app).await;
            });
        }
        bridge
    }

    fn received(&self, app: &AppHandle, document: IncomingBoard) {
        if let Ok(mut inbox) = self.inbox.lock() {
            inbox.retain(|item| {
                item.target.scope != document.target.scope
                    || item.target.board_id != document.target.board_id
            });
            if inbox.len() >= 64 {
                inbox.remove(0);
            }
            inbox.push(document);
        }
        let _ = app.emit_to("main", "lumen://markdown-bridge-incoming", ());
        let app = app.clone();
        let _ = app.clone().run_on_main_thread(move || {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        });
    }
}

#[tauri::command]
pub(crate) fn markdown_bridge_inbox(
    bridge: State<'_, Bridge>,
    expected_scope: String,
) -> Vec<IncomingBoard> {
    let mut ready = Vec::new();
    if let Ok(mut inbox) = bridge.inbox.lock() {
        inbox.retain(|item| {
            if item.target.scope != expected_scope {
                return true;
            }
            ready.push(item.clone());
            false
        });
    }
    ready
}

#[tauri::command]
pub(crate) async fn markdown_bridge_check(
    bridge: State<'_, Bridge>,
    target: Option<BoardTarget>,
) -> Result<Check, String> {
    let linked_port = match target {
        Some(target) => tauri::async_runtime::spawn_blocking(move || {
            store::with_target(&target, |_, _, link| {
                link.map(|(_, record)| record.reply.port().map_err(BridgeError::message))
                    .transpose()
            })
        })
        .await
        .map_err(|_| "无法读取联动记录")??,
        None => None,
    };
    let result = bridge.textcompare_endpoint(linked_port).await;
    let message = match result {
        Ok((_, true)) => "TextCompare 在线，可以收稿".into(),
        Ok((_, false)) if linked_port.is_some() => "TextCompare 在线，协议兼容".into(),
        Ok((_, false)) => "TextCompare 在线，更新后即可接收 Lumen 主动发来的稿件".into(),
        Err(error) => error.message(),
    };
    Ok(Check {
        online: result.is_ok(),
        message,
        listener_port: bridge.listener.as_ref().ok().copied(),
        listener_problem: bridge.listener.as_ref().err().cloned(),
    })
}

#[tauri::command]
pub(crate) async fn markdown_bridge_send(
    bridge: State<'_, Bridge>,
    target: BoardTarget,
) -> Result<(), String> {
    let _sending = bridge
        .outgoing
        .try_lock()
        .map_err(|_| "正在发送稿件，请稍候")?;
    let (port, accepts_drafts) = bridge
        .textcompare_endpoint(None)
        .await
        .map_err(BridgeError::message)?;
    if !accepts_drafts {
        return Err("TextCompare 当前版本还无法收稿，请更新 TextCompare".into());
    }
    let reply_port = bridge.listener.as_ref().ok().copied();
    let request =
        tauri::async_runtime::spawn_blocking(move || store::prepare_draft(&target, reply_port))
            .await
            .map_err(|_| "无法准备发送稿件")??;
    let receipt = http::send_draft(
        bridge.client().map_err(BridgeError::message)?,
        port,
        &request,
    )
    .await
    .map_err(BridgeError::message)?;
    if !receipt.opened_in_desktop {
        commands::open_path_os(std::path::Path::new(&receipt.editor_url))
            .map_err(|_| "TextCompare 已接收稿件，点击「送到 TextCompare」可重试打开")?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn markdown_bridge_status(target: BoardTarget) -> Result<LinkStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        store::with_target(&target, |root, _, link| store::status(root, link))
    })
    .await
    .map_err(|_| "无法读取联动记录")?
}

#[tauri::command]
pub(crate) async fn markdown_bridge_return(
    bridge: State<'_, Bridge>,
    target: BoardTarget,
    retry: bool,
) -> Result<Comparison, String> {
    let _sending = bridge.outgoing.try_lock().map_err(|_| "正在回传，请稍候")?;
    let client = bridge.client().map_err(BridgeError::message)?;
    let ready = tauri::async_runtime::spawn_blocking(move || store::begin(&target, retry))
        .await
        .map_err(|_| "无法准备回传稿件")??;
    let pending = match ready {
        store::Outgoing::Confirmed(comparison) => {
            return current_comparison(&bridge, comparison).await
        }
        store::Outgoing::Pending(pending) => pending,
    };
    let (port, _) = bridge
        .textcompare_endpoint(Some(pending.port))
        .await
        .map_err(BridgeError::message)?;
    let comparison = http::send_return(client, port, &pending.token, &pending.request)
        .await
        .map_err(BridgeError::message)?;
    tauri::async_runtime::spawn_blocking(move || store::finish(pending, comparison, port))
        .await
        .map_err(|_| "无法保存回传确认")?
}

async fn current_comparison(bridge: &Bridge, comparison: Comparison) -> Result<Comparison, String> {
    let hint = comparison
        .recorded_port(&comparison.transfer_id)
        .map_err(BridgeError::message)?;
    let (port, _) = bridge
        .textcompare_endpoint(Some(hint))
        .await
        .map_err(BridgeError::message)?;
    Ok(comparison.at_port(port))
}

#[tauri::command]
pub(crate) async fn markdown_bridge_open_comparison(
    bridge: State<'_, Bridge>,
    target: BoardTarget,
) -> Result<(), String> {
    let comparison = tauri::async_runtime::spawn_blocking(move || {
        store::with_target(&target, |_, _, link| {
            let (transfer, record) = link.ok_or("此稿件没有 TextCompare 往返记录")?;
            let last = record.last.ok_or("尚未收到回传确认")?;
            last.comparison
                .recorded_port(&transfer)
                .map_err(BridgeError::message)?;
            Ok(last.comparison)
        })
    })
    .await
    .map_err(|_| "无法读取回传确认")??;
    let comparison = current_comparison(&bridge, comparison).await?;
    commands::open_path_os(std::path::Path::new(&comparison.comparison_url))
}
