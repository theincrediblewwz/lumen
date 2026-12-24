// Single-use, QR-paired inbox. No file paths, deletes or graph commands on the wire.
mod channel;
mod list;
mod look;
pub(crate) mod link;
use crate::{commands, storage as st, sync};
use base64::{engine::general_purpose::STANDARD, Engine};
use channel::Channel;
use ring::{
    aead::*,
    rand::{SecureRandom, SystemRandom},
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashSet},
    io::{Read, Write},
    net::{Ipv4Addr, TcpStream},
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
#[serde(deny_unknown_fields)]
struct Item {
    id: String,
    text: String,
    check: bool,
    done: bool,
    x: f64,
    y: f64,
    rev: u64,
    // Absent for legacy peers. A blank value detaches just the phone-managed reference.
    #[serde(default)]
    image: Option<String>,
    #[serde(default, deserialize_with = "required_list")]
    checklist: Option<Value>,
    #[serde(default, deserialize_with="required_list")]
    w:Option<Value>,
    #[serde(default, deserialize_with="required_list")]
    appearance:Option<Value>,
    #[serde(default, rename="heatLabel", deserialize_with="required_list")]
    heat_label:Option<Value>,
    #[serde(default, rename="styleReset", deserialize_with="required_list")]
    style_reset:Option<Value>,
}
fn required_list<'de, D: serde::Deserializer<'de>>(input: D) -> Result<Option<Value>, D::Error> {
    Value::deserialize(input).map(Some)
}
fn err(e: impl ToString) -> String {
    e.to_string()
}
fn bytes(v: &impl serde::Serialize) -> Result<Vec<u8>, String> {
    serde_json::to_vec_pretty(v).map_err(err)
}

// The phone sends a resized still image. Verify the pixels before preparing
// any assets, so a damaged image cannot earn a successful batch receipt.
pub(crate) fn photo_size(data: &[u8]) -> Result<(u32, u32), String> {
    use image::{ImageDecoder, ImageFormat, ImageReader};
    let invalid = "随手记贴图损坏或不符合规格（静态 PNG/JPEG，最长边 2048 像素）";
    let format = image::guess_format(data).map_err(|_| invalid)?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(2048);
    limits.max_image_height = Some(2048);
    limits.max_alloc = Some(48 * 1024 * 1024);
    let cursor = std::io::Cursor::new(data);
    match format {
        ImageFormat::Png if data.ends_with(b"\0\0\0\0IEND\xaeB\x60\x82") => {
            let decoder =
                image::codecs::png::PngDecoder::with_limits(cursor, limits).map_err(|_| invalid)?;
            if decoder.is_apng().map_err(|_| invalid)? {
                return Err(invalid.into());
            }
            let size = decoder.dimensions();
            let mut pixels = vec![0; decoder.total_bytes() as usize];
            decoder.read_image(&mut pixels).map_err(|_| invalid)?;
            Ok(size)
        }
        ImageFormat::Jpeg if data.ends_with(&[0xff, 0xd9]) => {
            let mut reader = ImageReader::with_format(cursor, format);
            reader.limits(limits);
            let image = reader.decode().map_err(|_| invalid)?;
            Ok((image.width(), image.height()))
        }
        _ => Err(invalid.into()),
    }
}

fn photo(
    root: &Path,
    pid: &str,
    bid: &str,
    encoded: &str,
    files: &mut BTreeMap<String, Vec<u8>>,
) -> Result<st::DocRef, String> {
    let data = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(encoded)
        .map_err(|_| "贴图编码无效")?;
    if data.len() > 2 * 1024 * 1024 {
        return Err("随手记单张贴图最多 2 MiB".into());
    }
    let (pixel_width, pixel_height) = photo_size(&data)?;
    let mut prepared = crate::documents::prepare_image(data, "随手记贴图".into())?;
    prepared.reference.image_display = Some(st::ImageDisplay {
        pixel_width,
        pixel_height,
        width: 260.,
        resized: false,
    });
    for (path, bytes) in prepared.files {
        let dest = crate::documents::doc_path(root, pid, bid, &path)?;
        if dest.exists() {
            if std::fs::read(dest).map_err(err)? != bytes {
                return Err("已有贴图校验失败，未覆盖".into());
            }
        } else {
            files.insert(format!("{pid}/{bid}/{path}"), bytes);
        }
    }
    Ok(prepared.reference)
}

// Reserve the actual photo height, plus space for the caption. Never pack
// existing cards again on retry or when a user has arranged them on the Mac.
fn occupied_height(node: &st::BoardNode) -> f64 {
    let photo = node
        .docs
        .first()
        .and_then(|d| d.image_display.as_ref())
        .filter(|d| d.pixel_width > 0)
        .map_or(0., |d| {
            d.width * d.pixel_height as f64 / d.pixel_width as f64
        });
    let lines: usize = node
        .title
        .lines()
        .map(|line| line.chars().count().max(1).div_ceil(14))
        .sum();
    let height = photo
        + list::height(node)
        + if lines == 0 {
            0.
        } else {
            36. + lines as f64 * 28.
        };
    height
        .max(80.)
        .max(node.extra.get("h").and_then(Value::as_f64).unwrap_or(0.))
}

fn ingest(root: &Path, data: &[u8]) -> Result<String, String> {
    let Packet { boards } = serde_json::from_slice(data).map_err(err)?;
    if boards.is_empty() || boards.len() > 256 {
        return Err("单次最多同步 256 块白板".into());
    }
    let mut index = st::read_index(root)?;
    let layout = crate::project_canvas::read(root, &index)?;
    let mut files = BTreeMap::new();
    let mut project = match index
        .projects
        .iter()
        .find(|p| p.name == "临时白板" && layout.parent(&p.id).is_none())
    {
        Some(p) => st::read_project(root, &p.id)?,
        None => {
            let (_, p) = st::new_project(&mut index, "临时白板");
            files.insert("index.json".into(), bytes(&index)?);
            p
        }
    };
    let pid = project.id.clone();
    let mut existing = BTreeMap::new();
    let requested: HashSet<_> = boards.iter().map(|b| b.id.clone()).collect();
    for meta in &project.boards {
        if meta.kind.is_some() {
            continue;
        }
        let b = st::load_board(root, &pid, &meta.id)?;
        if let Some(id) = b.extra.get("pocketId").and_then(Value::as_str) {
            if requested.contains(id) {
                existing.insert(id.to_string(), b);
            }
        }
    }
    let now = st::now_iso();
    let mut added = 0;
    let mut updated = 0;
    let mut conflicts = 0;
    let mut photos = 0;
    let mut seen = HashSet::new();
    for sheet in boards {
        if sheet.rev == 0
            || sheet.title.trim().is_empty()
            || sheet.title.len() > 512
            || !seen.insert(sheet.id.clone())
            || st::safe_id(&sheet.id).is_err()
        {
            return Err("白板标识或名称无效".into());
        }
        let mut board = match existing.remove(&sheet.id) {
            Some(b) => b,
            None => {
                added += 1;
                st::new_board(&mut project, &sheet.title).1
            }
        };
        let mut changed = false;
        if sheet.rev
            > board
                .extra
                .get("pocketRev")
                .and_then(Value::as_u64)
                .unwrap_or(0)
        {
            if board
                .extra
                .get("pocketName")
                .is_none_or(|s| s == &board.name)
            {
                board.name = sheet.title.clone()
            }
            board.extra.insert("pocketName".into(), json!(sheet.title));
            board.extra.insert("pocketId".into(), json!(sheet.id));
            board.extra.insert("pocketRev".into(), json!(sheet.rev));
            changed = true;
        }
        // A conflict copy may no longer be last after the user reorders cards.
        let mut latest = BTreeMap::new();
        let mut heights = Vec::with_capacity(board.nodes.len() + sheet.items.len());
        for (i, node) in board.nodes.iter().enumerate() {
            heights.push(occupied_height(node));
            if let Some(id) = node.extra.get("pocketId").and_then(Value::as_str) {
                let rev = node
                    .extra
                    .get("pocketRev")
                    .and_then(Value::as_u64)
                    .unwrap_or(0);
                let entry = latest.entry(id.to_owned()).or_insert((rev, i));
                *entry = (*entry).max((rev, i));
            }
        }
        for n in sheet.items {
            list::validate(&n)?;
            look::validate_item(&n)?;
            let has_photo = n.image.as_ref().is_some_and(|data| !data.is_empty());
            if (n.text.trim().is_empty() && !has_photo)
                || n.text.len() > 65536
                || !seen.insert(n.id.clone())
                || st::safe_id(&n.id).is_err()
                || n.rev == 0
            {
                return Err("节点内容无效或过长".into());
            }
            let mut pos = (
                n.x.clamp(0., 1.) * 460. + 80.,
                // Leave the floating canvas controls clear on first open.
                n.y.clamp(0., 1000000.) + 116.,
            );
            let mut replace = None;
            if let Some(&(rev, i)) = latest.get(&n.id) {
                let old = &board.nodes[i];
                if rev == n.rev && look::styled(&n) && old.extra.get("pocketLookRev").and_then(Value::as_u64).unwrap_or(0)<rev {
                    let mut candidate=old.clone();
                    if !look::apply(&mut candidate,&n,false,false){
                        let mut copy=old.clone();
                        copy.id=st::new_id("n");
                        copy.x+=old.w+32.;
                        look::apply(&mut copy,&n,false,true);
                        board.nodes.push(copy);
                        heights.push(occupied_height(board.nodes.last().unwrap()));
                        conflicts+=1;
                    }else{
                        candidate.updated_at=now.clone();
                        heights[i]=occupied_height(&candidate);
                        board.nodes[i]=candidate;
                    }
                    changed=true;updated+=1;
                    continue;
                }
                if rev >= n.rev {
                    continue;
                }
                let photo_intact = old
                    .extra
                    .get("pocketPhoto")
                    .and_then(Value::as_str)
                    .is_none_or(|p| old.docs.iter().any(|d| d.path == p));
                if photo_intact && list::untouched(old, &n) && look::apply(&mut old.clone(),&n,false,false) {
                    replace = Some(i)
                } else {
                    conflicts += 1;
                    pos = (old.x + old.w + 32., old.y);
                }
            }
            let attachment = n
                .image
                .as_deref()
                .filter(|s| !s.is_empty())
                .map(|s| photo(root, &pid, &board.id, s, &mut files))
                .transpose()?;
            let standalone = has_photo && !n.check && n.text.trim().is_empty();
            let node = if let Some(i) = replace {
                &mut board.nodes[i]
            } else {
                board.nodes.push(st::BoardNode {
                    id: st::new_id("n"),
                    title: String::new(),
                    summary: None,
                    x: pos.0,
                    y: pos.1,
                    w: 260.,
                    color: None,
                    docs: vec![],
                    created_at: now.clone(),
                    updated_at: now.clone(),
                    extra: Default::default(),
                });
                board.nodes.last_mut().unwrap()
            };
            if n.image.is_some() {
                // Preserve all unrelated desktop attachments and never delete immutable assets.
                if let Some(Value::String(previous)) = node.extra.remove("pocketPhoto") {
                    if attachment.as_ref().is_some_and(|d| d.path == previous) {
                        node.extra.insert("pocketPhoto".into(), json!(previous));
                    } else {
                        node.docs.retain(|d| d.path != previous);
                    }
                }
                if let Some(mut doc) = attachment {
                    photos += 1;
                    if let Some(display) = &mut doc.image_display {
                        display.width = node.w;
                    }
                    if !node.docs.iter().any(|d| d.path == doc.path) {
                        node.extra.insert("pocketPhoto".into(), json!(doc.path));
                        node.docs.insert(0, doc);
                    }
                }
            }
            if standalone {
                node.extra.insert("sticker".into(), json!(true));
                node.extra.insert("pocketSticker".into(), json!(true));
            } else if node.extra.remove("pocketSticker").is_some() {
                node.extra.remove("sticker");
            }
            list::apply(node, n.check, n.done, n.checklist.clone());
            look::apply(node,&n,replace.is_none(),false);
            node.title = n.text;
            node.updated_at = now.clone();
            node.extra.insert("pocketText".into(), json!(node.title));
            node.extra.insert("pocketId".into(), json!(n.id));
            node.extra.insert("pocketRev".into(), json!(n.rev));
            let height = occupied_height(node);
            if let Some(i) = replace {
                heights[i] = height;
            } else {
                let (new, others) = board.nodes.split_last_mut().unwrap();
                let mut occupied: Vec<_> = others
                    .iter()
                    .zip(&heights)
                    .filter(|(o, h)| {
                        o.x < new.x + new.w + 16.
                            && o.x + o.w + 16. > new.x
                            && o.y + **h + 24. > new.y
                    })
                    .map(|(o, h)| (o.y, o.y + h + 24.))
                    .collect();
                occupied.sort_by(|a, b| a.0.total_cmp(&b.0));
                for (top, bottom) in occupied {
                    if top >= new.y + height + 24. {
                        break;
                    }
                    new.y = new.y.max(bottom);
                }
                heights.push(height);
            }
            changed = true;
            updated += 1;
        }
        if changed {
            board.updated_at = now.clone();
            let meta = project
                .boards
                .iter_mut()
                .find(|m| m.id == board.id)
                .ok_or("白板索引不匹配")?;
            meta.name = board.name.clone();
            meta.updated_at = now.clone();
            files.insert(format!("{pid}/{}/board.json", board.id), bytes(&board)?);
        }
    }
    if !files.is_empty() {
        project.updated_at = now;
        files.insert(format!("{pid}/project.json"), bytes(&project)?);
        sync::transaction(root, files)?
    }
    Ok(format!(
        "已接收 · 新建 {added} 块白板，更新 {updated} 个节点，收到 {photos} 张图片，另存 {conflicts} 条冲突"
    ))
}
static SESSION: Mutex<(String, String)> = Mutex::new((String::new(), String::new()));
// Do not block the window on a batch that already holds SESSION during commit.
#[tauri::command(async)]
pub fn pocket_stop(id: String) {
    if let Ok(mut s) = SESSION.lock() {
        if s.0 == id {
            s.0.clear()
        }
    }
}
#[tauri::command]
pub fn pocket_status(id: String) -> Result<String, String> {
    // This command runs on the UI thread. The receiver owns the lock until
    // the journal is durable, which can take time on a large photo batch.
    let s = match SESSION.try_lock() {
        Ok(s) => s,
        Err(std::sync::TryLockError::WouldBlock) => return Ok(String::new()),
        Err(e) => return Err(err(e)),
    };
    if s.0 != id {
        return Err("接收已关闭".into());
    }
    Ok(s.1.clone())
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
#[tauri::command]
pub fn pocket_start(
    scope: String,
    address: Option<Ipv4Addr>,
    transport: Option<Channel>,
) -> Result<Value, String> {
    if scope.len() != 16
        || !scope
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err("请先打开有效的资料目录，再刷新二维码".into());
    }
    let mode = transport.unwrap_or(Channel::Lan);
    let (server, ip) = channel::listen(mode, address)?;
    let port = server.local_addr().map_err(err)?.port();
    let mut secret = [0; 32];
    SystemRandom::new().fill(&mut secret).map_err(err)?;
    let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &secret).map_err(err)?);
    let id = st::new_id("pair");
    let ticket = json!({"id":id,"qr":{"v":"lumen1","images":1,"lists":1,"appearance":1,"transport":mode,"host":ip,"port":port,"key":STANDARD.encode(secret),"scope":scope}});
    *SESSION
        .try_lock()
        .map_err(|_| "上一批正在保存，稍后再刷新二维码")? = (id.clone(), String::new());
    std::thread::spawn(move || {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(120) {
            if pocket_status(id.clone()).as_deref() != Ok("") {
                return;
            }
            if let Ok((tcp, addr)) = server.accept() {
                if matches!(addr.ip(),std::net::IpAddr::V4(a) if mode.accepts(a)) {
                    let _ = tcp.set_nonblocking(false);
                    let _ = exchange(tcp, &key, &id, &scope, commands::root, start);
                }
            }
            std::thread::sleep(Duration::from_millis(90))
        }
        if let Ok(mut s) = SESSION.lock() {
            if s.0 == id && s.1.is_empty() {
                s.1 = "二维码已过期".into()
            }
        }
    });
    Ok(ticket)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn offline_retry_and_conflict() {
        let root = std::env::temp_dir().join(st::new_id("pocket"));
        std::fs::create_dir_all(&root).unwrap();
        let mut d = json!({"boards":[{"id":"sheet","rev":1,"title":"随笔","items":[{"id":"entry","text":"读书","check":false,"done":false,"rev":1,"x":0.2,"y":20}]},{"id":"blank","rev":1,"title":"空","items":[]}]});
        let send = |d: &Value| ingest(&root, &bytes(d).unwrap()).unwrap();
        send(&d);
        send(&d);
        let p = &st::read_index(&root).unwrap().projects[0].id;
        let pf = st::read_project(&root, p).unwrap();
        assert_eq!(pf.boards.len(), 2);
        let bid = &pf.boards[0].id;
        let get = || st::load_board(&root, p, bid).unwrap();
        let mut b = get();
        assert_eq!(b.nodes.len(), 1);
        b.nodes[0].title = "电脑修改".into();
        st::save_board(&root, &b).unwrap();
        d["boards"][0]["title"] = json!("灵感");
        d["boards"][0]["rev"] = json!(2);
        d["boards"][0]["items"][0]["rev"] = json!(2);
        d["boards"][0]["items"][0]["text"] = json!("手机修改");
        send(&d);
        send(&d);
        let b = get();
        assert_eq!(b.name, "灵感");
        assert_eq!(b.nodes.len(), 2);
        assert_eq!(b.nodes[0].title, "电脑修改");
        d["boards"][0]["rev"] = json!(3);
        d["boards"][0]["title"] = json!("未提交");
        d["boards"][1]["title"] = json!("");
        assert!(ingest(&root, &bytes(&d).unwrap()).is_err());
        assert_eq!(get().name, "灵感");
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[test]
fn encrypted_inbox_socket() {
    let root = std::env::temp_dir().join(st::new_id("receiver"));
    std::fs::create_dir_all(&root).unwrap();
    let scope = crate::board_operations::scope(&root).unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let mut secret = [0; 32];
    SystemRandom::new().fill(&mut secret).unwrap();
    let client = std::thread::spawn(move || {
        let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &secret).unwrap());
        let mut body =
            bytes(&json!({"boards":[{"id":"empty","title":"读书","items":[],"rev":1}]})).unwrap();
        let iv = [9; 12];
        key.seal_in_place_append_tag(
            Nonce::assume_unique_for_key(iv),
            Aad::from(b"lumen1"),
            &mut body,
        )
        .unwrap();
        let mut tcp = TcpStream::connect(address).unwrap();
        tcp.write_all(&((12 + body.len()) as u32).to_be_bytes())
            .unwrap();
        tcp.write_all(&iv).unwrap();
        tcp.write_all(&body).unwrap();
        let mut nonce = [0; 12];
        let mut reply = [0; 17];
        tcp.read_exact(&mut nonce).unwrap();
        tcp.read_exact(&mut reply).unwrap();
        assert_eq!(
            key.open_in_place(
                Nonce::assume_unique_for_key(nonce),
                Aad::from(iv),
                &mut reply
            )
            .unwrap(),
            &[1]
        );
    });
    *SESSION.lock().unwrap() = ("test".into(), String::new());
    let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &secret).unwrap());
    exchange(
        listener.accept().unwrap().0,
        &key,
        "test",
        &scope,
        || Ok(root.clone()),
        Instant::now(),
    )
    .unwrap();
    client.join().unwrap();
    assert_eq!(st::read_index(&root).unwrap().projects[0].name, "临时白板");
    std::fs::remove_dir_all(root).unwrap()
}

#[test]
fn pocket_photos_are_transactional_and_idempotent() {
    let root = std::env::temp_dir().join(st::new_id("photo"));
    std::fs::create_dir_all(&root).unwrap();
    let codec = base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let png = include_bytes!("../icons/32x32.png");
    let mut packet = json!({"boards":[{"id":"board","rev":1,"title":"相册","items":[
        {"id":"note","text":"窗边","check":false,"done":false,"x":0.1,"y":15,"rev":1,"image":codec.encode(png)},
        {"id":"sticker","text":"","check":false,"done":false,"x":0.8,"y":300,"rev":1,"image":codec.encode(png)}
    ]}]});
    let send = |v: &Value| ingest(&root, &bytes(v).unwrap());
    send(&packet).unwrap();
    send(&packet).unwrap();
    let pid = &st::read_index(&root).unwrap().projects[0].id;
    let bid = &st::read_project(&root, pid).unwrap().boards[0].id;
    let get = || st::load_board(&root, pid, bid).unwrap();
    let mut b = get();
    assert_eq!(b.nodes.len(), 2);
    assert_eq!(b.nodes[1].extra["sticker"], true);
    assert_eq!(b.nodes[0].docs.len(), 1);
    let path = &b.nodes[0].docs[0].path;
    assert_eq!(path, &b.nodes[1].docs[0].path);
    let read = crate::documents::read_payload(&root, pid, bid, path).unwrap();
    let attachment = read.attachment.unwrap();
    assert_eq!(
        crate::documents::verified_asset(
            &root,
            pid,
            bid,
            attachment.images.values().next().unwrap()
        )
        .unwrap(),
        png
    );
    let mut local = b.nodes[0].docs[0].clone();
    local.path = "docs/local.md".into();
    b.nodes[0].docs.push(local);
    st::save_board(&root, &b).unwrap();
    let n = &mut packet["boards"][0]["items"][0];
    n["rev"] = json!(2);
    n["image"] = json!(codec.encode(b"broken"));
    assert!(send(&packet).is_err());
    assert_eq!(get().nodes[0].extra["pocketRev"], 1);
    packet["boards"][0]["items"][0]["image"] = json!("");
    send(&packet).unwrap();
    let after = get();
    assert_eq!(after.nodes[0].docs.len(), 1);
    assert_eq!(after.nodes[0].docs[0].path, "docs/local.md");
    assert_eq!(after.nodes[1].docs.len(), 1);
    std::fs::remove_dir_all(root).unwrap()
}

#[test]
fn pocket_changes_preserve_mac_attachments_layout_and_conflicts() {
    let root = std::env::temp_dir().join(st::new_id("pocket_changes"));
    std::fs::create_dir_all(&root).unwrap();
    let codec = base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let first = include_bytes!("../icons/32x32.png");
    let second = include_bytes!("../icons/128x128.png");
    let send = |rev: u32, image: Option<&[u8]>| {
        let mut item = json!({"id":"photo","text":format!("手机 {rev}"),"check":true,"done":true,"x":0.2,"y":0,"rev":rev});
        if let Some(data) = image {
            item["image"] = json!(codec.encode(data));
        }
        let packet = json!({"boards":[{"id":"book","title":"相册","rev":1,"items":[item]}]});
        ingest(&root, &bytes(&packet).unwrap()).unwrap()
    };
    send(1, Some(first));
    let pid = &st::read_index(&root).unwrap().projects[0].id;
    let bid = &st::read_project(&root, pid).unwrap().boards[0].id;
    let read = || st::load_board(&root, pid, bid).unwrap();
    let mut board = read();
    let dir = root.join(pid).join(bid);
    let local = "docs/local.md";
    std::fs::write(dir.join(local), "原稿").unwrap();
    let original = board.nodes[0].docs[0].path.clone();
    board.viewport.zoom = 0.48;
    let old = &mut board.nodes[0];
    old.x = 425.;
    old.y = 319.;
    old.w = 380.;
    old.docs.push(st::DocRef {
        path: local.into(),
        title: "原稿".into(),
        bytes: None,
        image_display: None,
    });
    st::save_board(&root, &board).unwrap();
    send(2, None);
    assert_eq!(read().nodes[0].docs[0].path, original);
    send(3, Some(second));
    let updated = read();
    let node = &updated.nodes[0];
    assert_eq!(node.title, "手机 3");
    assert_eq!(node.extra["check"], true);
    assert_eq!(node.extra["done"], true);
    assert_eq!(
        (node.x, node.y, node.w, updated.viewport.zoom),
        (425., 319., 380., 0.48)
    );
    assert_ne!(node.docs[0].path, original);
    assert_eq!(node.docs[0].image_display.as_ref().unwrap().width, 380.);
    assert_eq!(node.docs[1].path, local);
    send(4, Some(b""));
    let removed = read();
    assert_eq!(removed.nodes[0].docs.len(), 1);
    assert_eq!(removed.nodes[0].docs[0].path, local);
    for path in [&original, &node.docs[0].path] {
        let doc = crate::documents::read_payload(&root, pid, bid, path).unwrap();
        let attachment = doc.attachment.unwrap();
        let bytes = crate::documents::verified_asset(
            &root,
            pid,
            bid,
            attachment.images.values().next().unwrap(),
        )
        .unwrap();
        assert_eq!(
            bytes,
            if path == &original {
                first.as_slice()
            } else {
                second.as_slice()
            }
        );
    }
    send(5, Some(first));
    let mut edited = read();
    edited.nodes[0].docs.remove(0);
    st::save_board(&root, &edited).unwrap();
    assert!(send(6, Some(second)).contains("另存 1 条冲突"));
    let mut both = read();
    assert_eq!(both.nodes.len(), 2);
    assert_eq!(both.nodes[0].docs[0].path, local);
    both.nodes.reverse();
    st::save_board(&root, &both).unwrap();
    send(6, Some(second));
    send(7, Some(second));
    assert_eq!(read().nodes.len(), 2);
    assert_eq!(read().nodes[0].title, "手机 7");
    assert_eq!(read().nodes[1].title, "手机 5");
    assert_eq!(std::fs::read_to_string(dir.join(local)).unwrap(), "原稿");
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn pocket_rejects_bad_images_before_publishing_any_board() {
    let root = std::env::temp_dir().join(st::new_id("pocket_invalid"));
    std::fs::create_dir_all(&root).unwrap();
    let codec = base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let png = include_bytes!("../icons/32x32.png");
    let mut wide = std::io::Cursor::new(Vec::new());
    image::RgbImage::new(2049, 1)
        .write_to(&mut wide, image::ImageFormat::Png)
        .unwrap();
    for data in [
        &png[..png.len() - 8],
        wide.get_ref().as_slice(),
        b"GIF89a",
        b"\xff\xd8\xff\xd9",
    ] {
        let packet = json!({"boards":[{"id":"valid","title":"第一块","rev":1,"items":[
            {"id":"pic","text":"","check":false,"done":false,"rev":1,"x":0,"y":0,"image":codec.encode(png)}
        ]},{"id":"invalid","title":"第二块","rev":1,"items":[
            {"id":"broken","text":"","check":false,"done":false,"rev":1,"x":0,"y":0,"image":codec.encode(data)}
        ]}]});
        assert!(ingest(&root, &bytes(&packet).unwrap()).is_err());
        assert!(st::read_index(&root).unwrap().projects.is_empty());
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(test)]
mod list_sync_tests {
    use super::*;

    fn batch() -> Value {
        json!({"boards":[{"id":"b","title":"日程","rev":1,"items":[
            {"id":"t","text":"准备","rev":1,"check":true,"done":false,"x":0,"y":0},
            {"id":"l","text":"野餐","rev":1,"check":false,"done":false,"x":0,"y":0,"checklist":{
            "headers":["时间","事项","备注"],"widths":[88,186,122],
            "rows":[{"id":"f","done":true,"cells":[{"text":"09:30"},{"text":"买花"},{"text":"两束"}]}]}}
        ]}]})
    }
    #[test]
    fn malformed_lists_reject_the_whole_packet() {
        let root = std::env::temp_dir().join(st::new_id("bad_lists"));
        std::fs::create_dir_all(&root).unwrap();
        for i in 0..10 {
            let mut data = batch();
            let item = &mut data["boards"][0]["items"][1];
            let l = &mut item["checklist"];
            match i {
                0 => l["rows"][0]["cells"][1]["text"] = json!("  "),
                1 => l["rows"][0]["cells"][0]["image"] = json!("invalid"),
                2 => l["rows"] = json!([l["rows"][0], l["rows"][0]]),
                3 => l["headers"] = json!(["事项"]),
                4 => l["rows"][0]["cells"][2]["text"] = json!("超".repeat(2731)),
                5 => l["rows"] = json!([]),
                6 => l["rows"][0]["done"] = json!(1),
                7 => item["checklist"] = Value::Null,
                8 => item["image"] = json!(""),
                _ => item["check"] = json!(true),
            }
            assert!(ingest(&root, &bytes(&data).unwrap()).is_err());
            assert!(st::read_index(&root).unwrap().projects.is_empty());
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn tasks_lists_and_desktop_changes_survive_retries() {
        let root = std::env::temp_dir().join(st::new_id("tasks"));
        std::fs::create_dir_all(&root).unwrap();
        let send = |d: &Value| ingest(&root, &bytes(d).unwrap()).unwrap();
        let mut data = batch();
        send(&data);
        send(&data);
        let pid = &st::read_index(&root).unwrap().projects[0].id;
        let bid = &st::read_project(&root, pid).unwrap().boards[0].id;
        let read = || st::load_board(&root, pid, bid).unwrap();
        let b = read();
        assert_eq!(b.nodes.len(), 2);
        assert_eq!(b.nodes[0].title, "准备");
        assert_eq!(b.nodes[0].extra["done"], false);
        assert_eq!(b.nodes[1].w, 464.);
        let list_id = b.nodes[1].id.clone();
        data["boards"][0]["items"][1]["rev"] = json!(2);
        data["boards"][0]["items"][1]["checklist"]["rows"][0]["done"] = json!(false);
        send(&data);
        let mut b = read();
        assert_eq!(b.nodes[1].id, list_id);
        assert_eq!(b.nodes[1].extra["checklist"]["rows"][0]["done"], false);
        b.nodes[1].extra.get_mut("checklist").unwrap()["widths"][1] = json!(300);
        b.nodes[1]
            .extra
            .insert("marks".into(), json!([{"id":"saved"}]));
        b.nodes[0].extra.insert("done".into(), json!(true));
        st::save_board(&root, &b).unwrap();
        data["boards"][0]["items"][1]["rev"] = json!(3);
        data["boards"][0]["items"][0]["rev"] = json!(2);
        data["boards"][0]["items"][0]["text"] = json!("重写");
        assert!(send(&data).contains("另存 2 条冲突"));
        send(&data);
        let b = read();
        assert_eq!(b.nodes.len(), 4);
        assert_eq!(b.nodes[0].extra["done"], true);
        assert_eq!(b.nodes[1].extra["checklist"]["widths"][1], 300);
        assert_eq!(b.nodes[1].extra["marks"][0]["id"], "saved");
        assert_eq!(b.nodes[2].title, "重写");
        assert_eq!(
            b.nodes[3].extra["checklist"]["rows"][0]["cells"][2]["text"],
            "两束"
        );
        std::fs::remove_dir_all(root).unwrap();
    }
}
