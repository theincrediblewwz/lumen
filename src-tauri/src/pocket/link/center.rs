use super::wire;
use super::*;
use tauri::AppHandle;

fn selections(q: &Value) -> Res<Set<String>> {
    let ids: Vec<String> = serde_json::from_value(q["boards"].clone()).map_err(err)?;
    if ids.len() > 256 {
        return Err("一次最多选择 256 块白板".into());
    }
    Ok(ids.into_iter().collect())
}

// The index has no node counts. Only inspect the board files when the user
// opens the picker. Never load attachment bytes or send this list to a peer.
#[derive(Deserialize)]
struct BoardSummary {
    id: String,
    #[serde(rename = "projectId")]
    project: String,
    #[serde(default)]
    nodes: Vec<serde::de::IgnoredAny>,
    #[serde(default)]
    edges: Vec<serde::de::IgnoredAny>,
    #[serde(rename = "markdownDocument")]
    document: Option<serde::de::IgnoredAny>,
}

fn choice(root: &Path, catalog: &Catalog, b: &str) -> Res<Value> {
    let (project, folder, meta) = catalog.0.get(b).ok_or("原白板不可用")?;
    let raw = fs::read(checked(root, &format!("{project}/{b}/board.json"))?).map_err(err)?;
    let board: BoardSummary = serde_json::from_slice(&raw).map_err(err)?;
    if board.id != b || &board.project != project {
        return Err("白板标识有变化".into());
    }
    let markdown = meta.kind.is_some() || board.document.is_some();
    Ok(
        json!({"id":b,"name":meta.name,"folder":folder,"markdown":markdown,
        "empty":!markdown && board.nodes.is_empty() && board.edges.is_empty(),
        "nodes":board.nodes.len(),"revision":docs::hash(&raw)}),
    )
}

pub(super) fn choices(root: &Path, s: &State, catalog: &Catalog, device: &str) -> Res<Value> {
    let peer = s.device(device)?;
    let mut options = Vec::new();
    let mut unavailable = 0;
    for b in catalog.0.keys().filter(|b| !peer.boards.contains_key(*b)) {
        match choice(root, catalog, b) {
            Ok(item) => options.push(item),
            Err(_) => unavailable += 1,
        }
    }
    Ok(json!({"boards":options,"unavailable":unavailable}))
}

// Add one grant; the picker must never silently revoke or reset other links.
pub(super) fn bind(root: &Path, s: &mut State, catalog: &Catalog, q: &Value) -> Res<()> {
    let device = id(q, "device")?;
    let b = id(q, "board")?;
    let peer = s.device(device)?;
    if peer.boards.contains_key(b) {
        return Err("已添加这块白板，请在手机上查看绑定".into());
    }
    if peer.boards.len() >= 256 {
        return Err("同步范围已达 256 块白板".into());
    }
    let item = choice(root, catalog, b)?;
    if item["revision"] != q["revision"] || item["empty"] != q["toMac"] {
        return Err("白板内容已变化，请重新选择".into());
    }
    changes::capture(
        root,
        &catalog.load(root, b)?,
        s.boards.entry(b.into()).or_default(),
        &Files::new(),
    )?;
    s.devices
        .get_mut(device)
        .unwrap()
        .boards
        .insert(b.into(), Grant::new()?);
    s.commit(root, Files::new())
}
pub(super) fn preview(root: &Path, catalog: &Catalog, ids: &Set<String>) -> Res<Value> {
    let mut boards = Vec::new();
    let mut revisions = Vec::new();
    for id in ids {
        let b = catalog.load(root, id)?;
        revisions.push((id, sync::board_revision(root, &b.project_id, id)?));
        boards.push(
            json!({"id":id,"name":b.name,"nodes":b.nodes.len(),"edges":b.edges.len(),
            "documents":b.nodes.iter().map(|n|n.docs.len()).sum::<usize>(),
            "markdown":markdown_board::kind(&b).is_some()}),
        );
    }
    Ok(json!({"boards":boards,"revision":docs::hash(&encode(&revisions)?)}))
}
pub(super) fn select(
    root: &Path,
    s: &mut State,
    catalog: &Catalog,
    device: &str,
    q: &Value,
) -> Res<()> {
    let ids = selections(q)?;
    if preview(root, catalog, &ids)?["revision"] != q["revision"] {
        return Err("预览后白板已变化，请再核对一次".into());
    }
    let d = s.devices.get_mut(device).ok_or("请先配对")?;
    // A phone can create a board while the selection dialog is open.
    if let Some(previous) = q.get("previous") {
        let prior: Set<String> = serde_json::from_value(previous.clone()).map_err(err)?;
        if !d.boards.keys().eq(prior.iter()) {
            return Err("同步范围已变化，请返回设备列表后重新选择".into());
        }
    }
    d.boards.retain(|k, _| ids.contains(k));
    for b in ids {
        if !d.boards.contains_key(&b) {
            changes::capture(
                root,
                &catalog.load(root, &b)?,
                s.boards.entry(b.clone()).or_default(),
                &Files::new(),
            )?;
            d.boards.insert(b, Grant::new()?);
        }
    }
    s.commit(root, Files::new())
}
pub(super) fn resolve(root: &Path, s: &mut State, catalog: &Catalog, q: &Value) -> Res<()> {
    let b = id(q, "board")?;
    let mut board = catalog.load(root, b)?;
    let original = board.clone();
    let l = s.boards.get_mut(b).ok_or("缺少白板版本")?;
    let mut files = Files::new();
    changes::capture(root, &board, l, &files)?;
    if q["op"] == "restore" {
        let key = field(q, "key")?;
        let row = l
            .rows
            .get(key)
            .filter(|r| q["rev"] == r.revision)
            .ok_or("删除内容已更新，请刷新")?;
        changes::restore(&mut board, key, row)?;
    } else {
        let cid = id(q, "conflict")?;
        let f = s
            .conflicts
            .remove(cid)
            .filter(|f| f.board == b)
            .ok_or("冲突已处理")?;
        let key = f.change.key();
        let rec = l.rows.get(&key);
        if q["rev"] != rec.map_or(0, |r| r.revision) {
            return Err("另一端已有新修改，请刷新后再核对".into());
        }
        // Keep both versions even after a decision. Neither is exposed to other peers.
        files.insert(
            format!(".lumen-sync/resolved/{cid}.json"),
            encode(&json!({"resolution":q["choice"],"phone":f,"computer":rec}))?,
        );
        match field(q, "choice")? {
            "mac" => {
                // Re-offer the chosen version even if the client already consumed its old revision.
                if let Some(winner) = l.rows.get_mut(&key) {
                    l.head += 1;
                    winner.revision = l.head;
                }
                return s.commit(root, files);
            }
            "phone" => {
                if let Some(r) = rec.filter(|r| r.deleted && !f.change.delete) {
                    changes::restore(&mut board, &key, r)?;
                }
                // The device may since have been revoked and paired again. The user
                // is reviewing a previously received attachment in its original staging area.
                changes::apply(root, &mut board, &f.change, &f.device, &f.grant, &mut files)?;
            }
            _ => return Err("请选择保留的版本".into()),
        }
    }
    changes::save(root, &mut board, &original, l, &mut files)?;
    s.commit(root, files)
}

fn status(root: &Path, state: &mut State, catalog: &Catalog, rescan: bool) -> Res<Value> {
    let mut dirty = false;
    if rescan {
        for (b, l) in &mut state.boards {
            if !state
                .devices
                .values()
                .any(|d| !d.paused && d.boards.contains_key(b))
                || !catalog.0.contains_key(b)
            {
                continue;
            }
            let head = l.head;
            changes::capture(root, &catalog.load(root, b)?, l, &Files::new())?;
            dirty |= l.head != head;
        }
        if dirty {
            state.commit(root, Files::new())?;
        }
    }
    let time = now();
    let devices=state.devices.iter().map(|(id,d)|{
        let count=d.boards.iter().map(|(b,g)|state.boards.get(b).map_or(0,|l|l.rows.values().filter(|r|r.revision>g.ack).count())).sum::<usize>();
        let links=d.boards.iter().map(|(b,g)|g.status(b,time)).collect::<Vec<_>>();
        json!({"id":id,"name":d.name,"transport":d.channel,"paused":d.paused,"online":!d.paused&&wire::online(id),
            "requests":d.requests,"links":links,
            "destination":d.destination.as_ref().map(|dest|&dest.project),
            "destinationName":creation::project_name(d,catalog),
            "boards":d.boards.keys().collect::<Vec<_>>(),"last":d.last,"pending":count,
            "unaccepted":d.boards.values().filter(|g|!g.bound()).count()})
    }).collect::<Vec<_>>();
    let boards = catalog
        .0
        .values()
        .map(|(_, p, b)| json!({"id":b.id,"name":b.name,"folder":p,"markdown":b.kind.is_some()}))
        .collect::<Vec<_>>();
    let conflicts = state
        .conflicts
        .iter()
        .map(|(k, c)| {
            let rec = state
                .boards
                .get(&c.board)
                .and_then(|l| l.rows.get(&c.change.key()));
            json!({"id":k,"board":c.board,"key":c.change.key(),"reason":c.reason,
            "rev":rec.map_or(0,|r|r.revision),"mac":rec.filter(|r|!r.deleted).map(|r|&r.data),
            "phone":c.change.set,"device":state.devices.get(&c.device).map(|d|&d.name)})
        })
        .collect::<Vec<_>>();
    let mut trash = vec![];
    for (b, l) in &state.boards {
        for (k, r) in l.rows.iter().filter(|(_, r)| r.deleted) {
            trash.push(json!({"board":b,"key":k,"rev":r.revision,"title":r.data.get("title").or_else(||r.data.get("label")).and_then(Value::as_str).unwrap_or("连线").chars().take(64).collect::<String>()}))
        }
    }
    Ok(json!({"devices":devices,"boards":boards,"conflicts":conflicts,"trash":trash}))
}
fn run(app: &AppHandle, scope: &str, q: &Value) -> Res<Value> {
    let op = field(q, "op")?;
    let mode = || serde_json::from_value::<Channel>(q["transport"].clone()).map_err(err);
    let mut qr = None;
    let _lock = sync::IO_LOCK.lock().map_err(err)?;
    let root = commands::root()?;
    ops::ensure_scope(&root, scope)?;
    if op == "rebind" {
        return listeners(app, scope);
    }
    let mut state = State::load(&root)?;
    if op == "questions" {
        if !state.devices.values().any(|d| d.requests && !d.paused) {
            return Ok(json!([]));
        }
        return Ok(requests::questions(&state, &Catalog::read(&root)?));
    }
    if op == "invite" {
        let m = mode()?;
        let addr = wire::listen(app, scope, m, true)?.ok_or("当前网络不可用")?;
        qr = Some(wire::invite(scope, m, addr)?);
    } else if op == "cancel" {
        wire::cancel(id(q, "device")?)?;
    } else if op == "approve" {
        let device = id(q, "device")?;
        let (name, channel) = wire::approve(scope, device, field(q, "code")?)?;
        state.devices.insert(
            device.to_owned(),
            Device {
                name,
                channel,
                paused: false,
                requests: false,
                destination: None,
                created: Map::new(),
                boards: Map::new(),
                last: 0,
            },
        );
        if let Err(e) = state.commit(&root, Files::new()) {
            let _ = wire::forget(scope, device);
            return Err(e);
        }
    } else if op == "forget" {
        let device = id(q, "device")?;
        state.devices.remove(device).ok_or("配对已解除")?;
        state.commit(&root, Files::new())?;
        wire::wake();
        wire::forget(scope, device)?;
    } else if op == "pause" || op == "network" {
        let d = state
            .devices
            .get_mut(id(q, "device")?)
            .ok_or("配对已解除")?;
        if op == "pause" {
            d.paused = q["paused"].as_bool().ok_or("无效开关")?;
            if d.paused {
                for g in d.boards.values_mut() {
                    g.transfers.invalidate();
                }
            }
        } else {
            let next = mode()?;
            if next != d.channel {
                for g in d.boards.values_mut() {
                    g.transfers.invalidate();
                }
            }
            d.channel = next;
        }
        state.commit(&root, Files::new())?;
        wire::wake();
    } else if !matches!(op, "start" | "poll" | "open") {
        let catalog = Catalog::read(&root)?;
        match op {
            "binding_choices" => return choices(&root, &state, &catalog, id(q, "device")?),
            "bind" => bind(&root, &mut state, &catalog, q)?,
            "destinations" => return creation::projects(&root, &catalog),
            "allow_create" => creation::authorize(&root, &mut state, &catalog, q)?,
            "preview" => return preview(&root, &catalog, &selections(q)?),
            "select" => select(&root, &mut state, &catalog, id(q, "device")?, q)?,
            "resolve" | "restore" => resolve(&root, &mut state, &catalog, q)?,
            "request_sync" | "answer_sync" | "later_sync" | "resume_link" => {
                requests::control(&root, &mut state, &catalog, id(q, "device")?, q, true)?;
                if matches!(op, "answer_sync" | "later_sync") {
                    return Ok(Value::Null);
                }
            }
            "sync" => {
                if state.device(id(q, "device")?)?.requests {
                    return Err("请选择一块已绑定的白板发起同步".into());
                }
            }
            _ => return Err("未知操作".into()),
        }
        if !matches!(op, "request_sync" | "answer_sync" | "later_sync") {
            wire::wake();
        }
    }
    wire::authorize(scope, &state)?;
    let mut result = listeners(app, scope)?;
    if op != "start" {
        let status = status(
            &root,
            &mut state,
            &Catalog::read(&root)?,
            matches!(op, "open" | "sync"),
        )?;
        if let (Some(result), Value::Object(data)) = (result.as_object_mut(), status) {
            result.extend(data)
        }
    }
    result["qr"] = json!(qr);
    Ok(result)
}

fn listeners(app: &AppHandle, scope: &str) -> Res<Value> {
    let invite = wire::pending(scope)?;
    let mut channels = json!({});
    let mut active = false;
    for (k, m) in [("tailscale", Channel::Tailscale), ("lan", Channel::Lan)] {
        let enabled = wire::enabled(scope, m)? || invite["transport"] == k;
        active |= enabled;
        channels[k] = match wire::listen(app, scope, m, enabled) {
            Ok(addr) => json!({"host":addr}),
            Err(e) => json!({"error":e}),
        };
    }
    Ok(json!({"active":active,"channels":channels,"invite":invite}))
}

#[tauri::command(async)]
pub(crate) fn device_center(app: AppHandle, scope: String, request: Value) -> Res<Value> {
    let action = || run(&app, &scope, &request);
    if matches!(request["op"].as_str(), Some("resolve" | "restore")) {
        wire::edit(&app, action)
    } else {
        action()
    }
}
