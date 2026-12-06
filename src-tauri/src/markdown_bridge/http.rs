use super::*;
use http_body_util::{BodyExt, Full, LengthLimitError, Limited};
use hyper::{
    body::{Bytes, Incoming},
    header, Method, Request, Response,
};
use hyper_util::rt::TokioIo;
use serde_json::json;
use std::{error::Error, io, time::Duration};
use tokio::{net::TcpListener as AsyncListener, sync::Semaphore, time::timeout};

pub(super) fn client() -> Result<reqwest::Client, reqwest::Error> {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .http1_only()
        .build()
}

fn json_type(value: &str) -> bool {
    value
        .split(';')
        .next()
        .is_some_and(|value| value.trim().eq_ignore_ascii_case("application/json"))
}

fn json_response(status: StatusCode, payload: serde_json::Value) -> Response<Full<Bytes>> {
    let mut result = Response::new(Full::new(Bytes::from(payload.to_string())));
    *result.status_mut() = status;
    result.headers_mut().insert(
        header::CONTENT_TYPE,
        header::HeaderValue::from_static("application/json; charset=utf-8"),
    );
    result.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    result.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        header::HeaderValue::from_static("nosniff"),
    );
    result
}

pub(super) async fn serve(listener: TcpListener, port: u16, bridge: Bridge, app: AppHandle) {
    let Ok(listener) = AsyncListener::from_std(listener) else {
        return;
    };
    let _announcement = bridge.discovery.publish(port);
    let slots = Arc::new(Semaphore::new(8));
    loop {
        let Ok((socket, _)) = listener.accept().await else {
            break;
        };
        let Ok(slot) = slots.clone().try_acquire_owned() else {
            continue;
        };
        let bridge = bridge.clone();
        let app = app.clone();
        tokio::spawn(async move {
            let _slot = slot;
            let connection = hyper::server::conn::http1::Builder::new()
                .keep_alive(false)
                .serve_connection(
                    TokioIo::new(socket),
                    hyper::service::service_fn(move |request| {
                        let bridge = bridge.clone();
                        let app = app.clone();
                        async move {
                            let response = handle(request, port, &bridge, &app)
                                .await
                                .unwrap_or_else(|error| {
                                    json_response(error.status, json!({ "error": error.message }))
                                });
                            Ok::<_, std::convert::Infallible>(response)
                        }
                    }),
                );
            let _ = timeout(Duration::from_secs(18), connection).await;
        });
    }
}

fn route(request: &Request<Incoming>, port: u16) -> Result<&str, BridgeError> {
    let expected_host = format!("127.0.0.1:{port}");
    let hosts = request.headers().get_all(header::HOST);
    let mut hosts = hosts.iter();
    if !hosts
        .next()
        .is_some_and(|host| host.as_bytes() == expected_host.as_bytes())
        || hosts.next().is_some()
        || request.headers().contains_key(header::ORIGIN)
        || request.uri().authority().is_some()
    {
        return Err(BridgeError::new(
            StatusCode::FORBIDDEN,
            "此接口只接受本机应用请求",
        ));
    }
    request
        .uri()
        .path_and_query()
        .and_then(|value| value.as_str().strip_prefix(PATH))
        .ok_or(BridgeError::new(StatusCode::NOT_FOUND, "没有此联动接口"))
}

async fn handle(
    request: Request<Incoming>,
    port: u16,
    bridge: &Bridge,
    app: &AppHandle,
) -> Result<Response<Full<Bytes>>, BridgeError> {
    let returning = match (request.method(), route(&request, port)?) {
        (&Method::GET, "/health") => {
            return Ok(json_response(
                StatusCode::OK,
                json!({ "app": "lumen", "protocol": PROTOCOL, "version": 1, "acceptsDraftReturns": true }),
            ))
        }
        (&Method::POST, "/import") => false,
        (&Method::POST, "/return") => true,
        _ => return Err(BridgeError::new(StatusCode::NOT_FOUND, "没有此联动接口")),
    };
    if !request
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(json_type)
    {
        return Err(BridgeError::new(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "联动请求需要 JSON",
        ));
    }
    let token = if returning {
        let token = request
            .headers()
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "))
            .filter(|value| value.len() == 43)
            .ok_or(BridgeError::new(
                StatusCode::FORBIDDEN,
                "缺少原白板的回传凭据",
            ))?;
        Some(token.to_owned())
    } else {
        None
    };
    let body = Limited::new(request.into_body(), BODY_LIMIT)
        .collect()
        .await
        .map_err(|error| {
            if error.downcast_ref::<LengthLimitError>().is_some() {
                BridgeError::new(StatusCode::PAYLOAD_TOO_LARGE, "联动请求体超过大小上限")
            } else {
                BridgeError::invalid()
            }
        })?
        .to_bytes();
    if let Some(token) = token {
        let request: ReturnRequest =
            serde_json::from_slice(&body).map_err(|_| BridgeError::invalid())?;
        let transfer_id = request.transfer_id.clone();
        let return_id = request.return_id.clone();
        let received =
            tauri::async_runtime::spawn_blocking(move || review::receive(request, &token))
                .await
                .map_err(|_| BridgeError::storage())??;
        let pending = received.board.is_some();
        if let Some(board) = received.board {
            bridge.received(app, board);
        }
        let status = if received.created {
            StatusCode::CREATED
        } else {
            StatusCode::OK
        };
        return Ok(json_response(
            status,
            json!({ "transferId": transfer_id, "returnId": return_id, "accepted": true, "pending": pending }),
        ));
    }
    let import: ImportRequest =
        serde_json::from_slice(&body).map_err(|_| BridgeError::invalid())?;
    let reply_port = import.validate()?;
    let (peer_port, _) = bridge.textcompare_endpoint(Some(reply_port)).await?;
    if peer_port != reply_port {
        return Err(BridgeError::invalid());
    }
    let id = import.transfer_id.clone();
    let (board, created) = tauri::async_runtime::spawn_blocking(move || store::receive(import))
        .await
        .map_err(|_| BridgeError::storage())??;
    bridge.received(app, board);
    Ok(json_response(
        if created {
            StatusCode::CREATED
        } else {
            StatusCode::OK
        },
        json!({ "transferId": id, "accepted": true }),
    ))
}

fn refused(error: &reqwest::Error) -> bool {
    let mut reason: Option<&dyn Error> = Some(error);
    while let Some(cause) = reason {
        if cause
            .downcast_ref::<io::Error>()
            .is_some_and(|err| err.kind() == io::ErrorKind::ConnectionRefused)
        {
            return true;
        }
        reason = cause.source();
    }
    false
}

fn peer_error(error: reqwest::Error) -> BridgeError {
    if refused(&error) {
        BridgeError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "TextCompare 没有打开，请打开后再试",
        )
    } else {
        BridgeError::new(
            StatusCode::GATEWAY_TIMEOUT,
            "TextCompare 暂时没有响应，可以重试",
        )
    }
}

const INCOMPATIBLE: BridgeError = BridgeError::new(
    StatusCode::BAD_GATEWAY,
    "TextCompare 端口未提供兼容的 Markdown 联动协议",
);

fn peer_request(
    client: &reqwest::Client,
    method: reqwest::Method,
    port: u16,
    endpoint: &str,
    milliseconds: u64,
) -> reqwest::RequestBuilder {
    let host = format!("127.0.0.1:{port}");
    client
        .request(method, format!("http://{host}{PATH}/{endpoint}"))
        .header(header::HOST, host)
        .timeout(Duration::from_millis(milliseconds))
}

async fn read_ack(mut response: reqwest::Response) -> Result<Vec<u8>, BridgeError> {
    if !response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .is_some_and(json_type)
        || response
            .content_length()
            .is_some_and(|length| length > ACK_LIMIT as u64)
    {
        return Err(INCOMPATIBLE);
    }
    let mut answer = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(peer_error)? {
        if answer.len() + chunk.len() > ACK_LIMIT {
            return Err(INCOMPATIBLE);
        }
        answer.extend_from_slice(&chunk);
    }
    Ok(answer)
}

pub(super) async fn check_peer(client: &reqwest::Client, port: u16) -> Result<bool, BridgeError> {
    let response = peer_request(client, reqwest::Method::GET, port, "health", 1600)
        .send()
        .await
        .map_err(peer_error)?;
    if response.status() != StatusCode::OK {
        return Err(INCOMPATIBLE);
    }
    let status: serde_json::Value =
        serde_json::from_slice(&read_ack(response).await?).map_err(|_| INCOMPATIBLE)?;
    if status["app"] != "textcompare" || status["protocol"] != PROTOCOL || status["version"] != 1 {
        return Err(INCOMPATIBLE);
    }
    Ok(status["acceptsLumenDrafts"] == true)
}

async fn post_markdown(
    client: &reqwest::Client,
    port: u16,
    endpoint: &str,
    token: Option<&str>,
    request: &impl Serialize,
) -> Result<reqwest::Response, BridgeError> {
    let body = serde_json::to_vec(request).map_err(|_| BridgeError::invalid())?;
    if body.len() > BODY_LIMIT {
        return Err(BridgeError::new(
            StatusCode::PAYLOAD_TOO_LARGE,
            "稿件超过请求体大小上限",
        ));
    }
    let call = peer_request(client, reqwest::Method::POST, port, endpoint, 12_000);
    let call = if let Some(token) = token {
        call.bearer_auth(token)
    } else {
        call
    };
    call.header(header::CONTENT_TYPE, "application/json")
        .body(body)
        .send()
        .await
        .map_err(peer_error)
}

pub(super) async fn send_draft(
    client: &reqwest::Client,
    port: u16,
    request: &DraftRequest,
) -> Result<DraftReceipt, BridgeError> {
    let response = post_markdown(client, port, "import", None, request).await?;
    let status = response.status();
    let message = match status {
        StatusCode::OK | StatusCode::CREATED => {
            let receipt: DraftReceipt =
                serde_json::from_slice(&read_ack(response).await?).map_err(|_| INCOMPATIBLE)?;
            receipt.validate(port, &request.transfer_id)?;
            return Ok(receipt);
        }
        StatusCode::NOT_FOUND => "TextCompare 当前版本未提供收稿接口",
        StatusCode::PAYLOAD_TOO_LARGE => "TextCompare 拒绝了超出大小上限的稿件",
        StatusCode::BAD_REQUEST | StatusCode::UNSUPPORTED_MEDIA_TYPE => {
            "TextCompare 拒绝了本次稿件格式"
        }
        StatusCode::CONFLICT => "TextCompare 报告本次发送编号冲突",
        _ => "TextCompare 暂未确认收稿，可重试发送",
    };
    Err(BridgeError::new(status, message))
}

pub(super) async fn send_return(
    client: &reqwest::Client,
    port: u16,
    token: &str,
    request: &ReturnRequest,
) -> Result<Comparison, BridgeError> {
    let response = post_markdown(client, port, "return", Some(token), request).await?;
    let status = response.status();
    match status {
        StatusCode::OK | StatusCode::CREATED => {}
        StatusCode::BAD_REQUEST | StatusCode::UNSUPPORTED_MEDIA_TYPE => {
            return Err(BridgeError::new(status, "TextCompare 拒绝了回传格式"))
        }
        StatusCode::FORBIDDEN => {
            return Err(BridgeError::new(status, "TextCompare 拒绝了本次回传凭据"))
        }
        StatusCode::NOT_FOUND => {
            return Err(BridgeError::new(status, "TextCompare 中找不到原发送记录"))
        }
        StatusCode::CONFLICT => {
            return Err(BridgeError::new(status, "TextCompare 报告本次回传编号冲突"))
        }
        StatusCode::PAYLOAD_TOO_LARGE => {
            return Err(BridgeError::new(
                status,
                "TextCompare 拒绝了超出大小上限的稿件",
            ))
        }
        _ => {
            return Err(BridgeError::new(
                status,
                "TextCompare 暂未确认回传，可重试本次稿件",
            ))
        }
    }
    let result: Comparison =
        serde_json::from_slice(&read_ack(response).await?).map_err(|_| INCOMPATIBLE)?;
    result.validate(port, &request.transfer_id, &request.return_id)?;
    Ok(result)
}
