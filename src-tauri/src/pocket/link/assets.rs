//! Content-addressed transfer. Remote clients never supply a Mac path.
//! A read is authorized by the current board's reachable documents, not by a digest guess.
use super::*;
const MAX: usize = 16 * 1024 * 1024;
const CHUNK: usize = 512 * 1024;
fn digest(q: &Value) -> Res<&str> {
    let h = field(q, "sha256")?;
    if h.len() != 64
        || !h
            .bytes()
            .all(|v| v.is_ascii_hexdigit() && !v.is_ascii_uppercase())
    {
        return Err("附件摘要无效".into());
    }
    Ok(h)
}
fn stage(root: &Path, device: &str, grant: &str, hash: &str) -> Res<std::path::PathBuf> {
    checked(
        root,
        &format!(
            ".lumen-sync/transfer/{}/{}/{}",
            st::safe_id(device)?,
            st::safe_id(grant)?,
            hash
        ),
    )
}
pub(super) fn put(root: &Path, device: &str, grant: &str, q: &Value) -> Res<Value> {
    let h = digest(q)?;
    let path = stage(root, device, grant, h)?;
    let size = number(q, "size")? as usize;
    if size > MAX {
        return Err("手机附件最多 16 MiB".into());
    }
    if path.is_file()
        && fs::metadata(&path).map_err(err)?.len() == size as u64
        && docs::hash(&fs::read(&path).map_err(err)?) == h
    {
        return Ok(json!({"received":size,"complete":true}));
    }
    let part = path.with_extension("part");
    checked(
        root,
        part.strip_prefix(root)
            .map_err(err)?
            .to_str()
            .ok_or("附件暂存目录无效")?,
    )?;
    let offset = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    // Recover a fully written upload if the process stopped between sync_all
    // and the final rename. Never report a completed chunk without verifying.
    if offset == size as u64 && part.is_file() {
        if docs::hash(&fs::read(&part).map_err(err)?) == h {
            sync::commit_temp_file(&part, &path)?;
            return Ok(json!({"received":size,"complete":true}));
        }
        fs::remove_file(&part).map_err(err)?;
        return Ok(json!({"received":0,"complete":false}));
    }
    if q.get("bytes").is_none() || number(q, "offset")? != offset {
        return Ok(json!({"received":offset,"complete":false}));
    }
    let data = STANDARD.decode(field(q, "bytes")?).map_err(err)?;
    if data.is_empty() && size > 0 || data.len() > CHUNK || offset as usize + data.len() > size {
        return Err("附件分块长度无效".into());
    }
    use std::io::Write;
    let dir = path.parent().unwrap();
    fs::create_dir_all(dir).map_err(err)?;
    let total: u64 = fs::read_dir(dir)
        .map_err(err)?
        .flatten()
        .filter_map(|f| f.metadata().ok().map(|m| m.len()))
        .sum();
    if total + data.len() as u64 > 256 * 1024 * 1024 {
        return Err("此设备的附件暂存已满".into());
    }
    let mut out = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&part)
        .map_err(err)?;
    out.write_all(&data)
        .and_then(|_| out.sync_all())
        .map_err(err)?;
    drop(out);
    let received = offset as usize + data.len();
    if received == size {
        if docs::hash(&fs::read(&part).map_err(err)?) != h {
            fs::remove_file(part).map_err(err)?;
            return Err("附件摘要不符，请重发".into());
        }
        sync::commit_temp_file(&part, &path)?;
    }
    Ok(json!({"received":received,"complete":received==size}))
}
fn describe(bytes: &[u8], mime: &str) -> Value {
    json!({"sha256":docs::hash(bytes),"size":bytes.len(),"mime":mime})
}
pub(super) fn inline_text(value: &str) -> Value {
    if value.len() > 128 * 1024 {
        json!({"body":describe(value.as_bytes(),"text/markdown")})
    } else {
        json!({"text":value})
    }
}
fn read(root: &Path, b: &st::BoardFile, path: &str, files: &Files) -> Res<Vec<u8>> {
    let full = docs::doc_path(root, &b.project_id, &b.id, path)?;
    let key = format!("{}/{}/{}", b.project_id, b.id, path);
    if let Some(bytes) = files.get(&key) {
        return Ok(bytes.clone());
    }
    if fs::metadata(&full).map_err(err)?.len() > docs::LIMIT as u64 {
        return Err("附件超出读取限制".into());
    }
    fs::read(full).map_err(err)
}
fn uid(n: &st::BoardNode, d: &st::DocRef) -> String {
    n.extra
        .get("deviceDocs")
        .and_then(|v| v[&d.path].as_str())
        .map(str::to_owned)
        .unwrap_or_else(|| format!("d_{}", docs::hash(d.path.as_bytes())))
}
pub(super) fn describe_docs(
    root: &Path,
    b: &st::BoardFile,
    n: &st::BoardNode,
    files: &Files,
) -> Res<Vec<Value>> {
    n.docs.iter().map(|d|{
        let mut item=json!({"id":uid(n,d),"title":d.title,"managed":n.extra.get("deviceDocs").is_some_and(|v|v.get(&d.path).is_some())});
        let bytes=match read(root,b,&d.path,files){Ok(bytes)=>bytes,Err(_)=>{item["unavailable"]=json!(true);return Ok(item)}};
        let source=st::decode_text(&bytes);
        let (meta,body)=docs::split(&source)?;
        item["body"]=describe(body.as_bytes(),"text/markdown");
        if let Some(m)=meta{
            let asset=|a:&docs::Asset|json!({"sha256":a.sha256,"size":a.size,"mime":a.media_type});
            item["images"]=Value::Object(m.images.iter().map(|(k,a)|(k.clone(),asset(a))).collect());
            item["original"]=asset(&m.original);
        }
        Ok(item)
    }).collect()
}
pub(super) fn get(root: &Path, b: &st::BoardFile, q: &Value) -> Res<Value> {
    let h = digest(q)?;
    let offset = number(q, "offset")? as usize;
    let send = |data: &[u8]| {
        if offset > data.len() {
            return Err("附件偏移无效".into());
        }
        Ok(
            json!({"sha256":h,"size":data.len(),"offset":offset,"bytes":STANDARD.encode(&data[offset..(offset+CHUNK).min(data.len())])}),
        )
    };
    if let Ok(m) = markdown_board::MarkdownDocument::read(b) {
        if docs::hash(m.text().as_bytes()) == h {
            return send(m.text().as_bytes());
        }
    }
    for n in &b.nodes {
        for d in &n.docs {
            let Ok(raw) = read(root, b, &d.path, &Files::new()) else {
                continue;
            };
            let text = st::decode_text(&raw);
            let (meta, body) = docs::split(&text)?;
            if docs::hash(body.as_bytes()) == h {
                return send(body.as_bytes());
            }
            if let Some(m) = meta {
                if let Some(a) = docs::assets(&m).find(|a| a.sha256 == h) {
                    return send(&docs::verified_asset(root, &b.project_id, &b.id, a)?);
                }
            }
        }
    }
    Err("附件不在当前授权白板内".into())
}
pub(super) fn staged(root: &Path, device: &str, grant: &str, q: &Value) -> Res<Vec<u8>> {
    let h = digest(q)?;
    let data = fs::read(stage(root, device, grant, h)?).map_err(|_| "请先上传缺少的附件")?;
    if data.len() > MAX || docs::hash(&data) != h {
        return Err("暂存附件校验失败".into());
    }
    Ok(data)
}
pub(super) fn attach(
    root: &Path,
    base: &str,
    n: &mut st::BoardNode,
    q: &Value,
    device: &str,
    grant: &str,
    files: &mut Files,
) -> Res<()> {
    let items = q
        .as_array()
        .filter(|v| v.len() <= 64)
        .ok_or("附件列表无效")?;
    let mut ids = Set::new();
    let mut paths = Set::new();
    let mut refs = Vec::new();
    let mut managed = json!({});
    for item in items {
        let key = id(item, "id")?;
        if !ids.insert(key) {
            return Err("附件 ID 重复".into());
        }
        let old = n.docs.iter().find(|d| uid(n, d) == key);
        let mobile = old.is_some_and(|d| {
            n.extra
                .get("deviceDocs")
                .is_some_and(|v| v.get(&d.path).is_some())
        });
        let reference = if item.get("sha256").is_none() {
            old.ok_or("缺少附件内容")?.clone()
        } else {
            if old.is_some() && !mobile {
                return Err("请保留电脑原件，新增独立附件".into());
            }
            let bytes = staged(root, device, grant, item)?;
            let title = field(item, "title")?;
            if title.len() > 1024 {
                return Err("附件名称过长".into());
            }
            let (reference, parts) = match field(item, "kind")? {
                "image" => {
                    let (pixel_width, pixel_height) = super::super::photo_size(&bytes)?;
                    let mut image = docs::prepare_image(bytes, title.into())?;
                    image.reference.image_display = Some(st::ImageDisplay {
                        width: n.w,
                        pixel_width,
                        pixel_height,
                        resized: false,
                    });
                    (image.reference, image.files)
                }
                "markdown" => {
                    if docs::split(std::str::from_utf8(&bytes).map_err(err)?)?
                        .0
                        .is_some()
                    {
                        return Err("手机不能写入原生附件头".into());
                    }
                    let path = format!("docs/phone_{}.md", digest(item)?);
                    (
                        st::DocRef {
                            path: path.clone(),
                            title: title.into(),
                            bytes: Some(bytes.len() as u64),
                            image_display: None,
                        },
                        Map::from([(path, bytes)]),
                    )
                }
                _ => return Err("手机新增附件仅支持 Markdown、PNG 和 JPEG".into()),
            };
            for (path, data) in parts {
                let dest = format!("{base}/{path}");
                let target = checked(root, &dest)?;
                if target.exists() {
                    if fs::read(target).map_err(err)? != data {
                        return Err("同名文档已有修改，未覆盖".into());
                    }
                } else {
                    files.insert(dest, data);
                }
            }
            reference
        };
        if !paths.insert(reference.path.clone()) {
            return Err("请勿重复挂载同一附件".into());
        }
        if mobile || old.is_none() {
            managed[&reference.path] = json!(key)
        }
        refs.push(reference);
    }
    // Omitted desktop references, including comments' source documents, stay on the node.
    for d in &n.docs {
        if !paths.contains(&d.path)
            && !n
                .extra
                .get("deviceDocs")
                .is_some_and(|v| v.get(&d.path).is_some())
        {
            refs.push(d.clone());
        }
    }
    n.docs = refs;
    n.extra.insert("deviceDocs".into(), managed);
    Ok(())
}
