use base64::{engine::general_purpose::STANDARD, Engine};
use ring::{
    aead::*,
    rand::{SecureRandom, SystemRandom},
};
use serde::Deserialize;
use serde_json::json;
use std::{
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::Path,
    sync::Mutex,
    time::{Duration, Instant},
};
#[derive(Deserialize)]
struct Packet {
    boards: Vec<Sheet>,
}
#[derive(Deserialize)]
struct Sheet {
    id: String,
    title: String,
    rev: u64,
    items: Vec<Item>,
}
#[derive(Deserialize)]
struct Item {
    id: String,
    text: String,
    check: bool,
    done: bool,
    x: f64,
    y: f64,
    rev: u64,
    image: Option<String>,
}
fn err(e: impl ToString) -> String {
    e.to_string()
}
fn exchange(
    mut tcp: TcpStream,
    key: &LessSafeKey,
    id: &str,
    scope: &str,
    root: impl FnOnce() -> Result<std::path::PathBuf, String>,
    start: Instant,
) -> Result<(), String> {
    tcp.set_read_timeout(Some(Duration::from_secs(5)))
        .map_err(err)?;
    tcp.set_write_timeout(Some(Duration::from_secs(5)))
        .map_err(err)?;
    let mut len = [0; 4];
    tcp.read_exact(&mut len).map_err(err)?;
    let size = u32::from_be_bytes(len) as usize;
    if !(28..=4_194_304).contains(&size) {
        return Err("长度无效".into());
    }
    let mut nonce = [0; 12];
    tcp.read_exact(&mut nonce).map_err(err)?;
    let mut buf = vec![0; size - 12];
    tcp.read_exact(&mut buf).map_err(err)?;
    let plain = key
        .open_in_place(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(b"lumen1"),
            &mut buf,
        )
        .map_err(err)?;
    let mut s = SESSION.lock().map_err(err)?;
    if start.elapsed() >= Duration::from_secs(120) || s.0 != id || !s.1.is_empty() {
        return Err("会话失效".into());
    }
    let result = (|| {
        let _g = sync::IO_LOCK.lock().map_err(err)?;
        let root = root()?;
        crate::board_operations::ensure_scope(&root, scope)?;
        ingest(&root, plain)
    })();
    let ok = result.is_ok();
    s.1 = result.unwrap_or_else(|e| format!("接收失败 · {e}"));
    drop(s);
    let mut reply = vec![u8::from(ok)];
    let mut iv = [0; 12];
    SystemRandom::new().fill(&mut iv).map_err(err)?;
    key.seal_in_place_append_tag(
        Nonce::assume_unique_for_key(iv),
        Aad::from(nonce),
        &mut reply,
    )
    .map_err(err)?;
    tcp.write_all(&iv)
        .and_then(|_| tcp.write_all(&reply))
        .map_err(err)
}

// Only the session, scope and disk layer are replaced. Never open a real library.
static SESSION: Mutex<(String, String)> = Mutex::new((String::new(), String::new()));
mod sync {
    pub static IO_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
}
mod board_operations {
    pub fn ensure_scope(_: &std::path::Path, s: &str) -> Result<(), String> {
        assert_eq!(s, "abcdef0123456789");
        Ok(())
    }
}
fn ingest(_: &Path, data: &[u8]) -> Result<String, String> {
    let p: Packet = serde_json::from_slice(data).map_err(err)?;
    let board = &p.boards[0];
    assert_eq!(board.title, "随手记");
    assert!(!board.id.is_empty() && board.rev == 1);
    assert_eq!(board.items[0].text, "联调");
    assert!(board.items[0].check && !board.items[1].check);
    assert_ne!(board.items[0].id, board.items[1].id);
    assert!(board
        .items
        .iter()
        .all(|n| n.x.is_finite() && n.y.is_finite() && n.rev > 0));
    let rows = &p.boards[0].items;
    assert_eq!(rows[1].text, "");
    assert_eq!(rows[0].image, rows[1].image);
    let image = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(rows[0].image.as_ref().unwrap())
        .unwrap();
    assert_eq!(rows[0].done, image.len() == 3);
    if image.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok("ok".into())
    } else {
        Err("invalid image".into())
    }
}
fn main() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut secret = [0; 32];
    SystemRandom::new().fill(&mut secret).unwrap();
    let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &secret).unwrap());
    let scope = "abcdef0123456789";
    for _ in 0..2 {
        *SESSION.lock().unwrap() = ("qa".into(), String::new());
        println!(
            "QR:{}",
            json!({"v":"lumen1","images":1,"host":"10.0.2.2","port":listener.local_addr().unwrap().port(),"scope":scope,"key":STANDARD.encode(secret)})
        );
        let tcp = listener.accept().unwrap().0;
        exchange(tcp, &key, "qa", scope, || Ok(".".into()), Instant::now()).unwrap();
    }
}
