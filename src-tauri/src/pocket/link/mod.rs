//! Phone-initiated connection, bidirectional requests on approved desktop boards.
//! No WebDAV credentials, chat history or native paths enter the wire projection.
use super::{err, look, st, Channel};
use crate::{board_operations as ops, commands, documents as docs, markdown_board, sync};
use base64::{engine::general_purpose::STANDARD, Engine};
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap as Map, BTreeSet as Set},
    fs,
    path::Path,
};
mod assets;
pub(crate) mod center;
mod changes;
mod creation;
mod requests;
#[cfg(test)]
mod tests;
mod wire;
type Res<T> = Result<T, String>;
type Files = Map<String, Vec<u8>>;
const STATE: &str = ".lumen-sync/paired-v2.json";
const MAX_PACKET: usize = 8 * 1024 * 1024;
const CAPS: [&str; 6] = [
    "delta",
    "tombstone",
    "sha256",
    "graph",
    "markdown",
    "appearance",
];
fn random<const N: usize>() -> Res<[u8; N]> {
    let mut out = [0; N];
    SystemRandom::new().fill(&mut out).map_err(err)?;
    Ok(out)
}
fn token() -> Res<String> {
    Ok(docs::hash(&random::<32>()?)[..32].to_owned())
}
fn field<'a>(v: &'a Value, k: &str) -> Res<&'a str> {
    v[k].as_str().ok_or_else(|| format!("缺少字段 {k}"))
}
fn number(v: &Value, k: &str) -> Res<u64> {
    v[k].as_u64()
        .filter(|n| *n <= 9007199254740991)
        .ok_or_else(|| format!("无效的版本号 {k}"))
}
fn id<'a>(v: &'a Value, k: &str) -> Res<&'a str> {
    st::safe_id(field(v, k)?)
}
fn encode(v: &impl Serialize) -> Res<Vec<u8>> {
    serde_json::to_vec(v).map_err(err)
}
fn checked(root: &Path, path: &str) -> Res<std::path::PathBuf> {
    ops::checked_path(root, path)
}
fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

#[derive(Serialize, Deserialize, Clone)]
struct Grant {
    token: String,
    accepted: bool,
    ack: u64,
    offered: u64,
    seq: u64,
    hash: String,
    receipt: Value,
    #[serde(default)]
    transfers: requests::Transfers,
}
impl Grant {
    fn new() -> Res<Self> {
        Ok(Self {
            token: token()?,
            accepted: false,
            ack: 0,
            offered: 0,
            seq: 0,
            hash: String::new(),
            receipt: Value::Null,
            transfers: Default::default(),
        })
    }
}
#[derive(Serialize, Deserialize)]
struct Device {
    name: String,
    channel: Channel,
    paused: bool,
    #[serde(default)]
    requests: bool,
    boards: Map<String, Grant>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    destination: Option<creation::Destination>,
    // Keep the ID after unsharing/deletion. A retry must never restore a grant.
    #[serde(default, skip_serializing_if = "Map::is_empty")]
    created: Map<String, String>,
    last: i64,
}
#[derive(Default, Serialize, Deserialize)]
struct Record {
    revision: u64,
    data: Value,
    deleted: bool,
    original: Value,
}
#[derive(Default, Serialize, Deserialize)]
struct Ledger {
    head: u64,
    rows: Map<String, Record>,
}
#[derive(Serialize, Deserialize)]
struct Conflict {
    board: String,
    device: String,
    grant: String,
    change: Change,
    seen: u64,
    reason: String,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
struct Change {
    kind: String,
    id: String,
    base: u64,
    #[serde(default)]
    delete: bool,
    #[serde(default)]
    set: Value,
}
impl Change {
    fn key(&self) -> String {
        format!("{}:{}", self.kind, self.id)
    }
}
#[derive(Default, Serialize, Deserialize)]
struct State {
    version: u8,
    devices: Map<String, Device>,
    boards: Map<String, Ledger>,
    conflicts: Map<String, Conflict>,
}
impl State {
    fn load(root: &Path) -> Res<Self> {
        let path = checked(root, STATE)?;
        let state = match fs::read(path) {
            Ok(data) => serde_json::from_slice::<Self>(&data).map_err(err)?,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Self {
                version: 2,
                ..Self::default()
            },
            Err(e) => return Err(err(e)),
        };
        if state.version != 2 {
            return Err("不支持此配对记录版本，原文件未更改".into());
        }
        Ok(state)
    }
    fn commit(&self, root: &Path, mut files: Files) -> Res<()> {
        files.insert(STATE.into(), encode(self)?);
        sync::transaction(root, files)
    }
    fn device(&self, d: &str) -> Res<&Device> {
        self.devices
            .get(d)
            .filter(|v| !v.paused)
            .ok_or_else(|| "设备已暂停或解除配对".into())
    }
    fn grant(&self, d: &str, b: &str, request: &Value) -> Res<&Grant> {
        self.device(d)?
            .boards
            .get(b)
            .filter(|g| request["grant"] == g.token)
            .ok_or_else(|| "白板未获授权或授权已更新".into())
    }
}

struct Catalog(Map<String, (String, String, st::BoardMeta)>, st::IndexFile);
impl Catalog {
    fn read(root: &Path) -> Res<Self> {
        let mut map = Map::new();
        let index = st::read_index(root)?;
        for p in &index.projects {
            st::safe_id(&p.id)?;
            checked(root, &format!("{}/project.json", p.id))?;
            for b in st::read_project(root, &p.id)?.boards {
                st::safe_id(&b.id)?;
                if map
                    .insert(b.id.clone(), (p.id.clone(), p.name.clone(), b))
                    .is_some()
                {
                    return Err("白板标识重复，请先检查资料库".into());
                }
            }
        }
        Ok(Self(map, index))
    }
    fn load(&self, root: &Path, b: &str) -> Res<st::BoardFile> {
        let (p, _, _) = self.0.get(b).ok_or("白板已移除，不从设备自动重建")?;
        checked(root, &format!("{p}/{b}/board.json"))?;
        let board = st::load_board(root, p, b)?;
        if board.id != b || &board.project_id != p {
            return Err("白板标识已变化".into());
        }
        Ok(board)
    }
}
fn verify_caps(v: &Value) -> Res<()> {
    if v["v"] != 2
        || !v["caps"]
            .as_array()
            .is_some_and(|a| CAPS.iter().all(|c| a.iter().any(|x| x == *c)))
    {
        return Err("协议版本或能力不匹配，请升级后再试".into());
    }
    Ok(())
}

// Serialized under IO_LOCK. Never wait for the socket, the editor or keychain here.
#[cfg(test)]
fn exchange(root: &Path, device: &str, q: &Value) -> Res<Value> {
    exchange_on(root, device, q, None)
}
fn exchange_on(root: &Path, device: &str, q: &Value, mode: Option<Channel>) -> Res<Value> {
    verify_caps(q)?;
    let op = field(q, "op")?;
    let mut s = State::load(root)?;
    let peer = s.device(device)?;
    if mode.is_some_and(|m| peer.channel != m) {
        return Err("该网络授权已撤销".into());
    }
    let catalog = Catalog::read(root)?;
    if op == "hello" {
        return requests::hello(root, &mut s, &catalog, device, q);
    }
    if op == "create_board" {
        return creation::create(root, &mut s, &catalog, device, q);
    }
    if matches!(op, "request_sync" | "answer_sync" | "finish_sync") {
        return requests::control(root, &mut s, &catalog, device, q, false);
    }
    let b = id(q, "board")?;
    let grant = s.grant(device, b, q)?;
    if op != "accept" && !grant.accepted {
        return Err("请先确认接收这块白板".into());
    }
    if !catalog.0.contains_key(b) {
        return Err("原白板不可用".into());
    }
    if peer.requests {
        grant.allow_packet(op, q, now())?;
    }
    if op == "put" {
        return assets::put(root, device, &grant.token, q);
    }
    let grant_token = grant.token.clone();
    let (last_seq, last_hash, last_receipt) =
        (grant.seq, grant.hash.clone(), grant.receipt.clone());
    let mut files = Files::new();
    let ledger = s.boards.entry(b.into()).or_default();
    let before = ledger.head;
    if op == "get" {
        return assets::get(root, &catalog.load(root, b)?, q);
    }
    if op == "push" {
        let seq = number(q, "seq")?;
        let hash = docs::hash(&encode(&q["changes"])?);
        if seq == last_seq && hash == last_hash {
            return Ok(last_receipt);
        }
        if seq != last_seq + 1 {
            return Err("批次不连续，保留本地发件箱并重新核对回执".into());
        }
    }
    let mut working = if op == "ack" {
        None
    } else {
        Some(catalog.load(root, b)?)
    };
    if let Some(board) = &working {
        changes::capture(root, board, ledger, &files)?;
    }
    let peer = s.devices.get_mut(device).unwrap();
    let grant = peer.boards.get_mut(b).unwrap();
    let response = match op {
        "accept" => {
            grant.accepted = true;
            json!({"head":ledger.head})
        }

        "pull" => {
            let after = number(q, "after")?;
            if after > grant.offered || after > ledger.head {
                return Err("同步位置不匹配，请重新核对设备".into());
            }
            let mut entries = ledger
                .rows
                .iter()
                .filter(|(_, r)| r.revision > after)
                .collect::<Vec<_>>();
            entries.sort_by_key(|(_, r)| r.revision);
            let mut cursor = after;
            let mut rows = vec![];
            let mut size = 0;
            for (k, r) in entries.into_iter().take(256) {
                let (kind, id) = k.split_once(':').ok_or("版本记录损坏")?;
                let row = json!({"kind":kind,"id":id,"rev":r.revision,"deleted":r.deleted,
                    "data":if r.deleted{&Value::Null}else{&r.data}});
                size += encode(&row)?.len();
                if size > MAX_PACKET - 4096 {
                    if rows.is_empty() {
                        return Err("单条记录超过上限，请拆分内容后再试".into());
                    }
                    break;
                }
                cursor = r.revision;
                rows.push(row);
            }
            grant.offered = grant.offered.max(cursor);
            if rows.is_empty() && before == ledger.head {
                return Ok(json!({"head":ledger.head,"cursor":cursor,"rows":rows}));
            }
            json!({"head":ledger.head,"cursor":cursor,"rows":rows})
        }
        "ack" => {
            let cursor = number(q, "cursor")?;
            if cursor > grant.offered {
                return Err("不能确认尚未发送的内容".into());
            }
            if peer.requests {
                if grant.acknowledge(cursor, now()) {
                    peer.last = now();
                }
            } else if cursor <= grant.ack && now() - peer.last < 60 {
                return Ok(json!({"ack":grant.ack}));
            } else {
                grant.ack = grant.ack.max(cursor);
                peer.last = now();
            }
            json!({"ack":grant.ack})
        }
        "push" => {
            let mut board = working.take().ok_or("白板未加载")?;
            let seq = number(q, "seq")?;
            let hash = docs::hash(&encode(&q["changes"])?);

            let changes: Vec<Change> = serde_json::from_value(q["changes"].clone()).map_err(err)?;
            if changes.is_empty() || changes.len() > 256 {
                return Err("一次只能提交 1 至 256 条变更".into());
            }
            if peer.requests && !grant.bound() {
                // Android 0.10 freezes the first upload as additions only, after
                // previewing an empty Mac board. A later edit invalidates that plan.
                if (grant.seq == 0
                    && (!board.nodes.is_empty()
                        || !board.edges.is_empty()
                        || grant.offered != ledger.head
                        || markdown_board::kind(&board).is_some()))
                    || (grant.seq > 0 && grant.receipt["head"] != ledger.head)
                    || changes.iter().any(|c| {
                        c.base != 0
                            || c.delete
                            || !matches!(c.kind.as_str(), "node" | "edge")
                            || ledger.rows.contains_key(&c.key())
                    })
                {
                    return Err(
                        "首次绑定只能向预览过的空白板添加内容，请核对原板，避免重复导入".into(),
                    );
                }
            }
            let mut ids = Set::new();
            let mut conflicts = vec![];
            let original = board.clone();
            for c in changes {
                if !ids.insert(c.key()) {
                    return Err("同一批次的记录重复".into());
                }
                let current = ledger.rows.get(&c.key());
                let rev = current.map_or(0, |v| v.revision);
                let conflict = changes::reason(&board, &c, current)?.or_else(|| {
                    let linked = c.delete
                        && c.kind == "node"
                        && board.edges.iter().any(|e| {
                            (e.from == c.id || e.to == c.id)
                                && ledger
                                    .rows
                                    .get(&format!("edge:{}", e.id))
                                    .is_some_and(|r| r.revision > grant.ack)
                        });
                    linked.then(|| "电脑有未确认的关联连线".to_owned())
                });
                if let Some(reason) = conflict {
                    let cid = token()?;
                    s.conflicts.insert(
                        cid.clone(),
                        Conflict {
                            board: b.into(),
                            device: device.into(),
                            grant: grant_token.clone(),
                            change: c,
                            seen: rev,
                            reason,
                        },
                    );
                    conflicts.push(cid);
                } else {
                    changes::apply(root, &mut board, &c, device, &grant_token, &mut files)?;
                }
            }
            if conflicts.len() < ids.len() {
                changes::save(root, &mut board, &original, ledger, &mut files)?;
            }
            grant.seq = seq;
            grant.hash = hash;
            if !peer.requests {
                peer.last = now();
            }
            grant.receipt = json!({"seq":seq,"head":ledger.head,"conflicts":conflicts});
            grant.receipt.clone()
        }
        _ => return Err("未知设备操作".into()),
    };
    let edited = !files.is_empty();
    s.commit(root, files)?;
    if edited {
        wire::wake();
    }
    Ok(response)
}
