//! Creating an empty native board is an optional extension to the wire protocol.
//! The destination is configured locally. Content still goes through accept/pull/push.
use super::*;

#[derive(Serialize, Deserialize)]
pub(super) struct Destination {
    pub project: String,
    target: String,
}

pub(super) fn project_name<'a>(d: &Device, catalog: &'a Catalog) -> Option<&'a str> {
    let project = &d.destination.as_ref()?.project;
    catalog
        .1
        .projects
        .iter()
        .find(|p| p.id == *project)
        .map(|p| p.name.as_str())
}

// Local UI only. Never include the whole project list or parent paths in hello.
pub(super) fn projects(root: &Path, catalog: &Catalog) -> Res<Value> {
    let index = &catalog.1;
    let layout = crate::project_canvas::read(root, index)?;
    let names: Map<_, _> = index
        .projects
        .iter()
        .map(|p| (p.id.as_str(), p.name.as_str()))
        .collect();
    let mut projects = Vec::new();
    for p in &index.projects {
        let mut parts = vec![p.name.as_str()];
        let mut parent = layout.parent(&p.id);
        while let Some(id) = parent {
            if parts.len() >= names.len() {
                return Err("目录层级异常，请检查项目".into());
            }
            let Some(name) = names.get(id) else { break };
            parts.push(*name);
            parent = layout.parent(id);
        }
        parts.reverse();
        projects.push(json!({"id":p.id,"path":parts.join(" / ")}));
    }
    Ok(json!(projects))
}

// Only called from the Mac device center. Rotate the target whenever the user
// changes the destination, so a queued request cannot land in another project.
pub(super) fn authorize(root: &Path, s: &mut State, catalog: &Catalog, q: &Value) -> Res<()> {
    let d = s.devices.get_mut(id(q, "device")?).ok_or("配对已解除")?;
    let project = q.get("project").ok_or("请选择项目或关闭新建权限")?;
    if project.is_null() {
        d.destination = None;
    } else {
        let p = id(q, "project")?;
        if !catalog.1.projects.iter().any(|row| row.id == p) {
            return Err("项目已移除，请重新选择".into());
        }
        if d.destination.as_ref().is_none_or(|dest| dest.project != p) {
            d.destination = Some(Destination {
                project: p.to_owned(),
                target: token()?,
            });
        }
    }
    s.commit(root, Files::new())
}

fn offer(b: &str, g: &Grant, name: Option<&str>, local: Option<&str>) -> Value {
    let mut board = json!({"id":b,"name":name,"available":name.is_some(),"grant":g.token,
        "accepted":g.accepted,"ack":g.ack,"seq":g.seq});
    if let Some(local) = local {
        board["localId"] = json!(local);
    }
    board
}

pub(super) fn hello(peer: &Device, catalog: &Catalog) -> Value {
    let origins: Map<_, _> = peer.created.iter().map(|(k, v)| (v, k.as_str())).collect();
    let boards = peer
        .boards
        .iter()
        .map(|(b, g)| {
            let name = catalog.0.get(b).map(|v| v.2.name.as_str());
            offer(b, g, name, origins.get(b).copied())
        })
        .collect::<Vec<_>>();
    let creation = peer
        .destination
        .as_ref()
        .zip(project_name(peer, catalog))
        .map(|(d, name)| json!({"target":d.target,"name":name}));
    // Optional capability, never a requirement for the baseline protocol.
    let caps = CAPS.into_iter().chain(["create_board"]).collect::<Vec<_>>();
    json!({"v":2,"caps":caps,"boards":boards,"creation":creation})
}

pub(super) fn create(
    root: &Path,
    s: &mut State,
    catalog: &Catalog,
    device: &str,
    q: &Value,
) -> Res<Value> {
    let peer = s.device(device)?;
    let dest = peer
        .destination
        .as_ref()
        .ok_or("CREATE_DISABLED 请在 Mac 上允许新建白板")?;
    if q["target"] != dest.target || project_name(peer, catalog).is_none() {
        return Err("TARGET_CHANGED 新建位置已失效，请重新确认".into());
    }
    // The caller may choose a name, never a directory, remote ID, grant or initial content.
    if !q.as_object().is_some_and(|o| {
        o.keys().all(|k| {
            matches!(
                k.as_str(),
                "v" | "caps" | "op" | "target" | "localId" | "name"
            )
        })
    }) {
        return Err("INVALID_CREATE 仅接受目标、手机白板标识和名称".into());
    }
    let local = id(q, "localId").map_err(|_| "INVALID_CREATE 无效的手机白板标识")?;
    let name = q["name"].as_str().unwrap_or("").trim();
    if name.is_empty() || name.chars().count() > 120 || name.chars().any(char::is_control) {
        return Err("INVALID_CREATE 白板名称需要 1 至 120 个可见字符".into());
    }
    if let Some(b) = peer.created.get(local) {
        let grant = peer
            .boards
            .get(b)
            .ok_or("BOARD_REVOKED 白板已移出同步范围，请在 Mac 重新授权")?;
        let (_, _, meta) = catalog
            .0
            .get(b)
            .ok_or("BOARD_UNAVAILABLE 原白板不可用，请在 Mac 检查")?;
        let board = offer(b, grant, Some(&meta.name), Some(local));
        let head = s
            .boards
            .get(b)
            .ok_or("BOARD_UNAVAILABLE 同步记录不可用")?
            .head;
        return Ok(json!({"created":false,"board":board,"head":head}));
    }
    if peer.boards.len() >= 256 {
        return Err("BOARD_LIMIT 同步范围已达 256 块白板".into());
    }
    let pid = &dest.project;
    let project_path = format!("{pid}/project.json");
    // Preserve unknown metadata on the project and its existing board entries.
    let bytes = fs::read(checked(root, &project_path)?).map_err(err)?;
    let mut project: st::ProjectFile = serde_json::from_slice(&bytes).map_err(err)?;
    let mut raw: Value = serde_json::from_slice(&bytes).map_err(err)?;
    if project.id != *pid {
        return Err("TARGET_CHANGED 项目标识已变化".into());
    }
    let (meta, board) = st::new_board(&mut project, name);
    let b = &meta.id;
    if catalog.0.contains_key(b)
        || s.boards.contains_key(b)
        || checked(root, &format!("{pid}/{b}"))?
            .try_exists()
            .map_err(err)?
    {
        return Err("白板标识冲突，请重试".into());
    }
    let mut files = Files::new();
    if raw.get("boards").is_none() {
        raw["boards"] = json!([]);
    }
    raw["boards"]
        .as_array_mut()
        .ok_or("项目中的白板索引无效")?
        .push(json!(&meta));
    raw["updated_at"] = json!(project.updated_at);
    files.insert(project_path, serde_json::to_vec_pretty(&raw).map_err(err)?);
    files.insert(format!("{pid}/{b}/board.json"), encode(&board)?);
    let mut ledger = Ledger::default();
    changes::capture(root, &board, &mut ledger, &files)?;
    let grant = Grant::new()?;
    let result =
        json!({"created":true,"board":offer(b,&grant,Some(name),Some(local)),"head":ledger.head});
    s.boards.insert(b.clone(), ledger);
    let peer = s.devices.get_mut(device).ok_or("配对已解除")?;
    peer.created.insert(local.into(), b.clone());
    peer.boards.insert(b.clone(), grant);
    peer.last = now();
    // One journal contains the project index, native board, grant, ledger and
    // idempotency mapping. The reply is sent only after durable commit.
    s.commit(root, files)?;
    wire::wake();
    Ok(result)
}
