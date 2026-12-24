//! One authenticated exchange per TCP connection. Server challenges make old frames unusable.
use super::super::channel;
use super::*;
use once_cell::sync::Lazy;
use ring::{aead, hkdf};
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, TcpStream},
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        mpsc, Arc, Mutex,
    },
    time::Duration,
};
use tauri::{Emitter, Listener};
use zeroize::Zeroizing;

const PORT: u16 = 46572;
// Reject unknown public connection IDs without reading any library data.
static ALLOWED: Lazy<Mutex<Map<String, (String, Channel)>>> = Lazy::new(Default::default);
pub(super) fn authorize(scope: &str, s: &State) -> Res<()> {
    *ALLOWED.lock().map_err(err)? = s
        .devices
        .iter()
        .filter(|(_, d)| !d.paused)
        .map(|(id, d)| (id.clone(), (scope.into(), d.channel)))
        .collect();
    Ok(())
}
// Called on sleep/wake and periodic address checks. Avoid reparsing every
// saved board and its recoverable records just to check two interfaces.
pub(super) fn enabled(scope: &str, mode: Channel) -> Res<bool> {
    Ok(ALLOWED
        .lock()
        .map_err(err)?
        .values()
        .any(|(s, m)| s == scope && *m == mode))
}
static INVITE: Mutex<Option<Invite>> = Mutex::new(None);
static LISTENERS: Mutex<Vec<Server>> = Mutex::new(Vec::new());
static CLIENTS: AtomicUsize = AtomicUsize::new(0);
struct Connection;
impl Connection {
    fn acquire() -> Option<Self> {
        let mut count = CLIENTS.load(Ordering::Relaxed);
        while count < 12 {
            match CLIENTS.compare_exchange_weak(
                count,
                count + 1,
                Ordering::SeqCst,
                Ordering::Relaxed,
            ) {
                Ok(_) => return Some(Self),
                Err(n) => count = n,
            }
        }
        None
    }
}
impl Drop for Connection {
    fn drop(&mut self) {
        CLIENTS.fetch_sub(1, Ordering::SeqCst);
    }
}
static SEEN: Lazy<Mutex<Map<String, i64>>> = Lazy::new(Default::default);
static WAKE: AtomicUsize = AtomicUsize::new(0);
static EDIT: Mutex<()> = Mutex::new(());
struct Server {
    scope: String,
    mode: Channel,
    ip: Ipv4Addr,
    active: Arc<AtomicBool>,
}
struct Invite {
    scope: String,
    id: String,
    key: Zeroizing<[u8; 32]>,
    mode: Channel,
    expires: i64,
    pending: Option<(String, Zeroizing<[u8; 32]>)>,
}
pub(super) fn wake() {
    WAKE.fetch_add(1, Ordering::SeqCst);
}
pub(super) fn online(id: &str) -> bool {
    SEEN.lock()
        .is_ok_and(|s| s.get(id).is_some_and(|t| now() - t <= 45))
}
fn account(scope: &str, id: &str) -> String {
    format!("lumen2-{scope}-{id}")
}
fn key32(s: &str) -> Res<Zeroizing<[u8; 32]>> {
    let raw = Zeroizing::new(STANDARD.decode(s).map_err(err)?);
    Ok(Zeroizing::new(
        raw.as_slice().try_into().map_err(|_| "设备凭据无效")?,
    ))
}
pub(super) fn invite(scope: &str, mode: Channel, ip: Ipv4Addr) -> Res<Value> {
    let key = Zeroizing::new(random::<32>()?);
    let id = token()?;
    let qr = json!({"v":"lumen2","scope":scope,"transport":mode,"host":ip,"port":PORT,"id":id,"key":STANDARD.encode(&*key),"caps":CAPS});
    *INVITE.lock().map_err(err)? = Some(Invite {
        scope: scope.into(),
        id,
        key,
        mode,
        expires: now() + 120,
        pending: None,
    });
    Ok(qr)
}
fn code(k: &[u8]) -> String {
    let hash = ring::digest::digest(&ring::digest::SHA256, k);
    format!(
        "{:06}",
        u32::from_be_bytes(hash.as_ref()[..4].try_into().unwrap()) % 1_000_000
    )
}
pub(super) fn pending(scope: &str) -> Res<Value> {
    let mut state = INVITE.lock().map_err(err)?;
    if state
        .as_ref()
        .is_some_and(|i| i.expires <= now() || i.scope != scope)
    {
        *state = None
    }
    Ok(match state.as_ref() {
        Some(i) => json!({"id":i.id,"expires":i.expires,"transport":i.mode,
            "candidate":i.pending.as_ref().map(|(name,key)|json!({"name":name,"code":code(key.as_slice())}))}),
        None => Value::Null,
    })
}
pub(super) fn cancel(id: &str) -> Res<()> {
    let mut state = INVITE.lock().map_err(err)?;
    if state.as_ref().is_some_and(|i| i.id == id) {
        *state = None
    }
    Ok(())
}
pub(super) fn approve(scope: &str, id: &str, pin: &str) -> Res<(String, Channel)> {
    let mut state = INVITE.lock().map_err(err)?;
    let i = state
        .as_ref()
        .filter(|i| i.scope == scope && i.id == id && i.expires > now())
        .ok_or("配对已过期")?;
    let (name, key) = i
        .pending
        .as_ref()
        .filter(|(_, k)| pin == code(k.as_slice()))
        .ok_or("请核对手机确认码")?;
    crate::secrets::set_secret(&account(scope, id), &STANDARD.encode(&**key))?;
    let info = (name.clone(), i.mode);
    *state = None;
    Ok(info)
}
pub(super) fn forget(scope: &str, id: &str) -> Res<()> {
    SEEN.lock().map_err(err)?.remove(id);
    crate::secrets::delete_secret(&account(scope, id))
}
fn disk<T>(scope: &str, f: impl FnOnce(&Path) -> Res<T>) -> Res<T> {
    let _lock = sync::IO_LOCK.lock().map_err(err)?;
    let root = commands::root()?;
    ops::ensure_scope(&root, scope)?;
    f(&root)
}
fn credentials(scope: &str, id: &str, mode: Channel) -> Res<(bool, Zeroizing<[u8; 32]>)> {
    {
        let state = INVITE.lock().map_err(err)?;
        if let Some(i) = state.as_ref().filter(|i| {
            i.scope == scope
                && i.mode == mode
                && i.id == id
                && i.expires > now()
                && i.pending.is_none()
        }) {
            return Ok((true, i.key.clone()));
        }
    }
    if !ALLOWED
        .lock()
        .map_err(err)?
        .get(id)
        .is_some_and(|(s, m)| s == scope && *m == mode)
    {
        return Err("设备或网络未授权".into());
    }
    let s =
        Zeroizing::new(crate::secrets::get_secret(&account(scope, id))?.ok_or("配对密钥不存在")?);
    Ok((false, key32(&s)?))
}
fn pair(scope: &str, id: &str, q: &Value) -> Res<Value> {
    verify_caps(q)?;
    if q["op"] != "pair" {
        return Err("请先在电脑确认配对".into());
    }
    let name = field(q, "name")?.trim();
    if name.is_empty() || name.len() > 96 || name.chars().any(char::is_control) {
        return Err("设备名称无效".into());
    }
    let key = key32(field(q, "secret")?)?;
    let mut state = INVITE.lock().map_err(err)?;
    let i = state
        .as_mut()
        .filter(|i| i.scope == scope && i.id == id && i.expires > now() && i.pending.is_none())
        .ok_or("配对会话已失效")?;
    i.pending = Some((name.to_owned(), key));
    Ok(json!({"pending":true,"expires":i.expires}))
}

fn cipher(key: &[u8], challenge: &[u8], id: &str, direction: &str) -> Res<aead::LessSafeKey> {
    let prk = hkdf::Salt::new(hkdf::HKDF_SHA256, challenge).extract(key);
    let context = format!("lumen2/{direction}/{id}");
    let mut bytes = Zeroizing::new([0; 32]);
    prk.expand(&[context.as_bytes()], hkdf::HKDF_SHA256)
        .map_err(err)?
        .fill(bytes.as_mut())
        .map_err(err)?;
    Ok(aead::LessSafeKey::new(
        aead::UnboundKey::new(&aead::AES_256_GCM, bytes.as_ref()).map_err(err)?,
    ))
}
fn read_frame(socket: &mut TcpStream, key: &aead::LessSafeKey) -> Res<Value> {
    let mut len = [0; 4];
    socket.read_exact(&mut len).map_err(err)?;
    let len = u32::from_be_bytes(len) as usize;
    if !(28..=MAX_PACKET).contains(&len) {
        return Err("无效帧长".into());
    }
    let mut iv = [0; 12];
    socket.read_exact(&mut iv).map_err(err)?;
    let mut data = Zeroizing::new(vec![0; len - 12]);
    socket.read_exact(&mut data).map_err(err)?;
    let raw = key
        .open_in_place(
            aead::Nonce::assume_unique_for_key(iv),
            aead::Aad::from(b"lumen2"),
            &mut data,
        )
        .map_err(err)?;
    serde_json::from_slice(raw).map_err(err)
}
fn write_frame(socket: &mut TcpStream, key: &aead::LessSafeKey, v: &Value) -> Res<()> {
    let iv = random::<12>()?;
    let mut data = encode(v)?;
    if data.len() > MAX_PACKET - 28 {
        return Err("响应过大".into());
    }
    key.seal_in_place_append_tag(
        aead::Nonce::assume_unique_for_key(iv),
        aead::Aad::from(b"lumen2"),
        &mut data,
    )
    .map_err(err)?;
    socket
        .write_all(&((data.len() + 12) as u32).to_be_bytes())
        .and_then(|_| socket.write_all(&iv))
        .and_then(|_| socket.write_all(&data))
        .map_err(err)
}
fn editor_event(
    app: &tauri::AppHandle,
    send: &'static str,
    reply: &'static str,
    request: &str,
) -> Res<()> {
    let (tx, rx) = mpsc::channel();
    let id = request.to_string();
    let listener = app.listen(reply, move |event| {
        if let Ok(data) = serde_json::from_str::<Value>(event.payload()) {
            if data["requestId"] == id {
                let _ = tx.send(data.get("error").is_none_or(Value::is_null));
            }
        }
    });
    let result = app.emit_to(
        "main",
        send,
        json!({"requestId":request,"deadline":chrono::Utc::now().timestamp_millis()+8000}),
    );
    let ok = result.is_ok() && rx.recv_timeout(Duration::from_secs(8)) == Ok(true);
    app.unlisten(listener);
    if ok {
        Ok(())
    } else {
        Err("电脑正在编辑或刷新，请稍后重试".into())
    }
}
pub(super) fn edit<T>(app: &tauri::AppHandle, f: impl FnOnce() -> Res<T>) -> Res<T> {
    let _edit = EDIT.try_lock().map_err(|_| "其他设备正在同步，请重试")?;
    let id = token()?;
    let result =
        editor_event(app, "lumen://flush-editor", "lumen://flush-complete", &id).and_then(|_| f());
    if result.is_ok() {
        let _ = editor_event(
            app,
            "lumen://library-changed",
            "lumen://refresh-complete",
            &id,
        );
    }
    let _ = app.emit_to("main", "lumen://release-editor", json!({"requestId":id}));
    result
}

fn handle(app: &tauri::AppHandle, mut socket: TcpStream, scope: &str, mode: Channel) -> Res<()> {
    socket.set_nonblocking(false).map_err(err)?;
    socket
        .set_read_timeout(Some(Duration::from_secs(8)))
        .map_err(err)?;
    socket
        .set_write_timeout(Some(Duration::from_secs(8)))
        .map_err(err)?;
    let mut raw_id = [0; 32];
    socket.read_exact(&mut raw_id).map_err(err)?;
    let id = std::str::from_utf8(&raw_id).map_err(err)?;
    if !id.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("设备编号无效".into());
    }
    let (pairing, key) = credentials(scope, id, mode)?;
    let challenge = random::<32>()?;
    socket.write_all(&challenge).map_err(err)?;
    let request = read_frame(
        &mut socket,
        &cipher(key.as_slice(), &challenge, id, "request")?,
    )?;
    let run = || {
        if pairing {
            return pair(scope, id, &request);
        }
        verify_caps(&request)?;
        SEEN.lock().map_err(err)?.insert(id.into(), now());
        if request["op"] == "wait" {
            let w = WAKE.load(Ordering::SeqCst);
            for _ in 0..50 {
                if w != WAKE.load(Ordering::SeqCst) {
                    break;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            return Ok(json!({"sync":true}));
        }
        let apply = || disk(scope, |root| exchange_on(root, id, &request, Some(mode)));
        if matches!(request["op"].as_str(), Some("push" | "create_board")) {
            edit(app, apply)
        } else {
            apply()
        }
    };
    let payload = match run() {
        Ok(data) => {
            // Notify only after a durable change. The window retrieves the
            // latest scoped requests, never trusts event data as an answer.
            if matches!(
                request["op"].as_str(),
                Some("request_sync" | "answer_sync" | "finish_sync" | "ack" | "create_board")
            ) {
                let _ = app.emit_to("main", "lumen://device-requests", scope);
            }
            json!({"ok":true,"result":data})
        }
        Err(e) => json!({"ok":false,"error":e}),
    };
    write_frame(
        &mut socket,
        &cipher(key.as_slice(), &challenge, id, "response")?,
        &payload,
    )
}

pub(super) fn listen(
    app: &tauri::AppHandle,
    scope: &str,
    mode: Channel,
    enabled: bool,
) -> Res<Option<Ipv4Addr>> {
    let mut list = LISTENERS.lock().map_err(err)?;
    let address = if enabled {
        channel::address(mode).ok()
    } else {
        None
    };
    list.retain(|s| {
        let keep = s.scope == scope && (s.mode != mode || Some(s.ip) == address);
        if !keep {
            s.active.store(false, Ordering::Release)
        }
        keep
    });
    if !enabled {
        return Ok(None);
    }
    if list.iter().any(|s| s.mode == mode) {
        return Ok(address);
    }
    let (listener, ip) = channel::listen_on(mode, address, PORT)?;
    let active = Arc::new(AtomicBool::new(true));
    list.push(Server {
        mode,
        scope: scope.into(),
        ip,
        active: active.clone(),
    });
    let app = app.clone();
    let scope = scope.to_owned();
    std::thread::spawn(move || {
        while active.load(Ordering::Acquire) {
            if let Ok((socket, peer)) = listener.accept() {
                if matches!(peer.ip(),std::net::IpAddr::V4(ip) if mode.accepts(ip)) {
                    let Some(slot) = Connection::acquire() else {
                        continue;
                    };
                    let app = app.clone();
                    let scope = scope.clone();
                    std::thread::spawn(move || {
                        let _ = handle(&app, socket, &scope, mode);
                        drop(slot);
                    });
                }
            } else {
                std::thread::sleep(Duration::from_millis(80));
            }
        }
    });
    Ok(Some(ip))
}

#[cfg(test)]
mod tests {
    use super::super::tests::Library;
    use super::*;
    #[test]
    fn frame_roundtrip_and_wrong_direction_rejected() {
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let mut s = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut r, _) = listener.accept().unwrap();
        let key = random::<32>().unwrap();
        let msg = json!({"op":"hello","v":2,"caps":CAPS});
        for direction in ["request", "response"] {
            let c = random::<32>().unwrap();
            write_frame(&mut s, &cipher(&key, &c, "test", "request").unwrap(), &msg).unwrap();
            let result = read_frame(&mut r, &cipher(&key, &c, "test", direction).unwrap());
            if direction == "request" {
                assert_eq!(result.unwrap(), msg)
            } else {
                assert!(result.is_err())
            }
        }
    }
    // Explicit opt-in for developers who have compiled scripts/DeviceProtocolProbe.kt.
    #[test]
    fn jvm_probe_if_configured() {
        let Ok(cp) = std::env::var("LUMEN_JVM_PROBE_CP") else {
            return;
        };
        run_probe(&cp, "DeviceProtocolProbeKt", |_, _| {});
    }

    #[test]
    #[ignore = "requires Android 0.10 Kotlin sources and scripts/SyncRequestProbe.kt"]
    fn jvm_request_probe() {
        let cp = std::env::var("LUMEN_JVM_PROBE_CP").unwrap();
        let t = run_probe(&cp, "SyncRequestProbeKt", |t, q| {
            let action = |op: &str, key: &str, accept: bool| {
                let query = json!({"op":op,"board":q["board"],"grant":q["grant"],"requestId":key,"accept":accept});
                requests::control(
                    &t.root,
                    &mut State::load(&t.root).unwrap(),
                    &Catalog::read(&t.root).unwrap(),
                    "phone",
                    &query,
                    true,
                )
                .unwrap();
            };
            match (q["op"].as_str(), q["requestId"].as_str()) {
                (Some("request_sync"), Some("phone-decline")) => {
                    action("later_sync", "phone-decline", false);
                    action("answer_sync", "phone-decline", false);
                }
                (Some("request_sync"), Some("phone-ok")) => {
                    let mut b = t.board();
                    let mut node = b.nodes[0].clone();
                    node.id = "mac-added".into();
                    node.title = "电脑新增".into();
                    b.nodes.push(node);
                    st::save_board(&t.root, &b).unwrap();
                    action("answer_sync", "phone-ok", true);
                }
                (Some("finish_sync"), Some("phone-ok")) => {
                    action("request_sync", "mac-decline", false)
                }
                (Some("answer_sync"), Some("mac-decline")) => {
                    let mut b = t.board();
                    b.nodes
                        .iter_mut()
                        .find(|n| n.id == "mac-added")
                        .unwrap()
                        .title = "电脑更新".into();
                    st::save_board(&t.root, &b).unwrap();
                    action("request_sync", "mac-ok", false);
                }
                (Some("finish_sync"), Some("mac-ok")) => {
                    let original = t.board();
                    let blank =
                        st::create_board(&t.root, &original.project_id, &original.name).unwrap();
                    let catalog = Catalog::read(&t.root).unwrap();
                    let mut s = State::load(&t.root).unwrap();
                    let choices = center::choices(&t.root, &s, &catalog, "phone").unwrap();
                    let destination = &choices["boards"][0];
                    assert_eq!(destination["id"], blank.id);
                    center::bind(
                        &t.root,
                        &mut s,
                        &catalog,
                        &json!({"device":"phone","board":blank.id,
                        "revision":destination["revision"],"toMac":true}),
                    )
                    .unwrap();
                }
                _ => {}
            }
        });
        let board = t.board();
        assert_eq!(board.nodes.len(), 3);
        let photo = board.nodes.iter().find(|n| n.title == "手机图片").unwrap();
        assert_eq!(photo.x, 118.0);
        assert_eq!(photo.docs.len(), 1);
        let state = State::load(&t.root).unwrap();
        assert_eq!(state.devices["phone"].boards[&board.id].seq, 2);
        let (added, g) = state.devices["phone"]
            .boards
            .iter()
            .find(|(k, _)| **k != board.id)
            .unwrap();
        assert!(g.bound());
        assert_eq!(g.seq, 1);
        let target = Catalog::read(&t.root)
            .unwrap()
            .load(&t.root, added)
            .unwrap();
        assert_eq!(target.nodes.len(), 1);
        assert_eq!(target.nodes[0].title, "手机首发");
        assert!(state.conflicts.is_empty());
    }

    fn run_probe(cp: &str, class: &str, after: impl Fn(&Library, &Value)) -> Library {
        let t = Library::new();
        let server = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        server.set_nonblocking(true).unwrap();
        let mut qr = invite("probe", Channel::Lan, Ipv4Addr::LOCALHOST).unwrap();
        qr["port"] = json!(server.local_addr().unwrap().port());
        let id = qr["id"].as_str().unwrap().to_owned();
        let mut child = std::process::Command::new("java")
            .args(["-cp", cp, class])
            .stdin(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        writeln!(child.stdin.take().unwrap(), "{qr}").unwrap();
        let start = std::time::Instant::now();
        let mut key = key32(qr["key"].as_str().unwrap()).unwrap();
        'client: for n in 0..128 {
            let mut sock = loop {
                if let Ok((sock, _)) = server.accept() {
                    break sock;
                }
                if let Some(status) = child.try_wait().unwrap() {
                    assert!(status.success());
                    break 'client;
                }
                assert!(start.elapsed() < Duration::from_secs(30));
                std::thread::sleep(Duration::from_millis(10));
            };
            sock.set_nonblocking(false).unwrap();
            sock.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
            let mut name = [0; 32];
            sock.read_exact(&mut name).unwrap();
            assert_eq!(&name, id.as_bytes());
            let salt = random::<32>().unwrap();
            sock.write_all(&salt).unwrap();
            let q = read_frame(
                &mut sock,
                &cipher(key.as_slice(), &salt, &id, "request").unwrap(),
            )
            .unwrap();
            let result = if n == 0 {
                pair("probe", &id, &q)
            } else {
                exchange(&t.root, "phone", &q)
            }
            .unwrap();
            after(&t, &q);
            write_frame(
                &mut sock,
                &cipher(key.as_slice(), &salt, &id, "response").unwrap(),
                &json!({"ok":true,"result":result}),
            )
            .unwrap();
            if n == 0 {
                assert!(pending("probe").unwrap()["candidate"]["code"].is_string());
                assert!(pair("probe", &id, &q).is_err());
                key = key32(q["secret"].as_str().unwrap()).unwrap();
                cancel(&id).unwrap();
            }
        }
        assert!(child.wait().unwrap().success());
        assert!(t.board().nodes.iter().any(|n| n.title == "JVM 修改"));
        t
    }
}
